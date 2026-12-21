import { NextRequest, NextResponse } from 'next/server';
import { masterDb } from '@/lib/masterDbStore';

export const dynamic = 'force-dynamic';

function getN8nBaseUrl(): string {
  const raw = (process.env.N8N_WEBHOOK_BASE_URL || 'https://n8n.viyond.tech/webhook')
    .trim()
    .replace(/\/+$/, '');
  return raw.endsWith('/webhook') ? raw : `${raw}/webhook`;
}

export async function POST(req: NextRequest) {
  const startTime = performance.now();
  let payload: Record<string, any> = {};

  try {
    payload = await req.json();
  } catch {
    return NextResponse.json(
      { success: false, message: 'Invalid JSON request payload' },
      { status: 400 }
    );
  }

  // Handle Owner Telegram Bot decision if delivered to this endpoint
  if (payload.action === 'telegram_owner_decision') {
    const { orderId, decision } = payload;
    const order = masterDb.dataPesananKyc.find((o) => o.orderId === orderId);
    if (!order) {
      return NextResponse.json({ status: 'error', message: 'Order not found' }, { status: 404 });
    }

    if (decision === 'approve') {
      const lockedPlate = masterDb.lockAvailableUnitForOrder(order.categoryId) || 'DK 4821 FBV';
      order.status = 'cod_approved_locked';
      order.assignedPlate = lockedPlate;
      order.whatsappMessagePreview = `E-RECEIPT TERKONFIRMASI (#${order.orderId}): Halo ${order.fullName}, pesanan COD Anda untuk ${order.categoryName} (Pelat: ${lockedPlate}) telah disetujui Owner! Kurir kami sedang menuju ${order.hotelAndRoom} untuk pengantaran pukul ${order.deliveryTime}.`;
    } else {
      order.status = 'rejected';
    }

    return NextResponse.json({
      status: 'ok',
      order,
      categories: masterDb.getPublicAggregatedInventory(),
      inventarisMotor: masterDb.inventarisMotor,
    });
  }

  // IF Node: OpenAI Vision OCR Clarity Check
  // "Jika BURAM: Langsung kirim respons berstatus error_blur dengan pesan peringatan.
  // Turis bisa langsung mengganti fotonya detik itu juga di halaman web tanpa harus mengulang pengisian dari awal."
  const idCardStatus = String(payload.idCardStatus || '').toLowerCase();
  const isBlurry =
    idCardStatus === 'blurry' ||
    idCardStatus === 'buram' ||
    payload.ocrStatus === 'BURAM' ||
    payload.simulateBlur === true;

  if (isBlurry) {
    console.warn('[API /api/n8n/create-booking] Rejected blurry ID card photo (OpenAI Vision IF Node).');
    return NextResponse.json(
      {
        success: false,
        status: 'error_blur',
        ocrStatus: 'BURAM',
        error:
          'AI Vision OCR detected glare/blur on 1. Passport / ID Card (KTP). Please retake photo clearly without flash before submitting.',
        message:
          'AI Vision OCR detected glare/blur on 1. Passport / ID Card (KTP). Please retake photo clearly without flash before submitting.',
      },
      { status: 422 }
    );
  }

  // Validation: ensure mandatory fields exist
  const customerName = String(payload.customerName || payload.fullName || '').trim();
  const whatsapp = String(payload.whatsapp || payload.whatsappNumber || '').trim();
  const startDate = String(payload.startDate || '').trim();
  const endDate = String(payload.endDate || '').trim();

  const missingFields: string[] = [];
  if (!customerName) missingFields.push('customerName');
  if (!whatsapp) missingFields.push('whatsapp');
  if (!startDate) missingFields.push('startDate');
  if (!endDate) missingFields.push('endDate');

  if (missingFields.length > 0) {
    console.warn('[API /api/n8n/create-booking] Blocked incomplete request. Missing fields:', missingFields);
    return NextResponse.json(
      {
        success: false,
        message: `Validation failed: missing required booking fields [${missingFields.join(', ')}]`,
        missingFields,
      },
      { status: 400 }
    );
  }

  // Normalization check for optional online plate lock on successful n8n response
  const categoryId = String(payload.categoryId || payload.unitId || 'nmax').toLowerCase();
  const rawPm = String(payload.paymentMethod || '').toUpperCase();
  const isOnline = rawPm.includes('ONLINE') || rawPm.includes('INSTANT') || rawPm.includes('QRIS');

  const targetWebhookUrl = `${getN8nBaseUrl()}/web-booking-kyc`;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    const webhookHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'x-viyond-secret': process.env.N8N_WEBHOOK_SECRET || '',
    };

    // Forward request to n8n webhook with cache: 'no-store'
    const n8nResponse = await fetch(targetWebhookUrl, {
      method: 'POST',
      headers: webhookHeaders,
      cache: 'no-store',
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const elapsedMs = Math.round(performance.now() - startTime);
    const rawText = await n8nResponse.text();

    let responseData: any = {};
    if (rawText && rawText.trim().length > 0) {
      try {
        responseData = JSON.parse(rawText);
      } catch {
        responseData = { message: rawText };
      }
    }

    console.log('[API /api/n8n/create-booking] Latency:', `${elapsedMs}ms`);
    console.log('[API /api/n8n/create-booking] Status:', n8nResponse.status);

    if (n8nResponse.ok) {
      if (isOnline) {
        masterDb.lockAvailableUnitForOrder(categoryId);
      }

      // Hide temporary/random plate number while order is still PENDING / pending_approval
      const responseStatus = String(
        responseData?.status || responseData?.order?.status || 'PENDING'
      )
        .trim()
        .toLowerCase();
      if (responseStatus === 'pending' || responseStatus === 'pending_approval') {
        if (responseData && typeof responseData === 'object') {
          responseData.assignedPlate = 'Menunggu Alokasi Unit';
          if (responseData.order && typeof responseData.order === 'object') {
            responseData.order.assignedPlate = 'Menunggu Alokasi Unit';
          }
        }
      }

      return NextResponse.json(responseData, {
        status: 200,
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      });
    }

    // If n8n responded with 422 (e.g. n8n OpenAI Vision node flagged photo as blurry)
    if (n8nResponse.status === 422 || responseData?.status === 'error_blur') {
      return NextResponse.json(responseData, { status: 422 });
    }

    console.error('[create-booking] Upstream HTTP status:', n8nResponse.status);
    return NextResponse.json(
      {
        success: false,
        status: 'bad_gateway',
        message: 'Booking service could not process the request.',
        upstreamStatus: n8nResponse.status,
      },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    console.error('[create-booking] Booking service unavailable.');
    return NextResponse.json(
      {
        success: false,
        status: 'bad_gateway',
        message: 'Booking service unavailable. Please try again later.',
      },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
