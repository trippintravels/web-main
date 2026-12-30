import { describe, expect, test } from 'vitest';
import {
  waNumber, waLink, waIntent, WA_PKG,
  enquiryTemplate, travellerTemplate, bookingTemplate,
} from '@/lib/whatsapp.js';

describe('waNumber (normalise to wa.me international form)', () => {
  test('10-digit Indian mobile gets the 91 country code', () => {
    expect(waNumber('9876543210')).toBe('919876543210');
  });
  test('strips spaces, dashes and symbols before coding', () => {
    expect(waNumber('98765 43210')).toBe('919876543210');
    expect(waNumber('987-654-3210')).toBe('919876543210');
  });
  test('drops a single leading national trunk 0', () => {
    expect(waNumber('09876543210')).toBe('919876543210');
  });
  test('a number already carrying a country code passes through', () => {
    expect(waNumber('+91 98765 43210')).toBe('919876543210');
    expect(waNumber('919876543210')).toBe('919876543210');
    expect(waNumber('15551234567')).toBe('15551234567'); // US
  });
  test('blank / too-short input returns empty string', () => {
    expect(waNumber('')).toBe('');
    expect(waNumber(null)).toBe('');
    expect(waNumber(undefined)).toBe('');
    expect(waNumber('12345')).toBe('');
  });
});

describe('waLink (wa.me)', () => {
  test('builds a bare link with no text', () => {
    expect(waLink('919876543210')).toBe('https://wa.me/919876543210');
  });
  test('url-encodes the pre-filled message', () => {
    expect(waLink('919876543210', 'Hi there & welcome')).toBe(
      'https://wa.me/919876543210?text=Hi%20there%20%26%20welcome'
    );
  });
  test('empty number yields empty link', () => {
    expect(waLink('', 'hi')).toBe('');
  });
});

describe('waIntent (Android explicit-package deep link)', () => {
  test('targets the regular WhatsApp package with a wa.me fallback', () => {
    const i = waIntent('919876543210', 'Hi', 'app');
    expect(i.startsWith('intent://send?phone=919876543210&text=Hi#Intent;')).toBe(true);
    expect(i).toContain('scheme=whatsapp');
    expect(i).toContain('package=' + WA_PKG.app);
    expect(i).toContain('S.browser_fallback_url=' + encodeURIComponent('https://wa.me/919876543210?text=Hi'));
    expect(i.endsWith(';end')).toBe(true);
  });
  test('targets the Business package when asked', () => {
    expect(waIntent('919876543210', '', 'business')).toContain('package=' + WA_PKG.business);
  });
  test('unknown app defaults to regular WhatsApp', () => {
    expect(waIntent('919876543210', '', 'nope')).toContain('package=' + WA_PKG.app);
  });
  test('empty number yields empty string', () => {
    expect(waIntent('', 'hi', 'app')).toBe('');
  });
});

describe('message templates', () => {
  test('enquiry names the person and destination', () => {
    expect(enquiryTemplate({ name: 'Priya Sharma', destination: 'Sikkim' })).toBe(
      "Hi Priya, thanks for reaching out to Trippin' Travels about Sikkim. How can we help plan your trip?"
    );
  });
  test('enquiry omits the destination clause when blank', () => {
    expect(enquiryTemplate({ name: 'Priya' })).toBe(
      "Hi Priya, thanks for reaching out to Trippin' Travels. How can we help plan your trip?"
    );
  });
  test('missing name falls back to a friendly greeting', () => {
    expect(travellerTemplate({})).toBe("Hi there, this is Trippin' Travels. ");
  });
  test('traveller greets by first name only', () => {
    expect(travellerTemplate({ name: 'Arun Das' })).toBe("Hi Arun, this is Trippin' Travels. ");
  });
  test('booking references the display id', () => {
    expect(bookingTemplate({ customer_name: 'Meera', display_id: 'T6' })).toBe(
      "Hi Meera, this is Trippin' Travels regarding your booking (T6). "
    );
  });
  test('booking without a ref still greets', () => {
    expect(bookingTemplate({ customer_name: 'Meera' })).toBe(
      "Hi Meera, this is Trippin' Travels regarding your booking. "
    );
  });
});
