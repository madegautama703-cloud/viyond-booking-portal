import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateLivePrice, calculateRentalDays } from '../src/lib/priceCalculator.ts';

const bike = { dailyPrice: 100000, weeklyPrice: 600000, monthlyPrice: 2000000 };

test('same-day rentals count as one day', () => {
  assert.equal(calculateRentalDays('2026-01-01', '2026-01-01'), 1);
});

test('weekly rate plus one extra day and one delivery', () => {
  assert.equal(calculateLivePrice(bike, 8, { fee: 50000 }).totalAmount, 750000);
});

test('both labels show the capped monthly price for four weeks', () => {
  const quote = calculateLivePrice(bike, 28);
  assert.equal(quote.totalAmount, bike.monthlyPrice);
  assert.match(quote.tierLabelEn, /2000k/);
  assert.match(quote.tierLabelId, /2000rb/);
});
