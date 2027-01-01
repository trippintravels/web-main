import { describe, test, expect } from 'vitest';
import { buildXlsx, sheetXml, colLetter } from './xlsx.js';

describe('colLetter', () => {
  test('0-based index → spreadsheet column letters', () => {
    expect(colLetter(0)).toBe('A');
    expect(colLetter(25)).toBe('Z');
    expect(colLetter(26)).toBe('AA');
    expect(colLetter(27)).toBe('AB');
  });
});

describe('sheetXml', () => {
  test('numbers become numeric cells, strings inline, blanks empty; header row styled by default', () => {
    const xml = sheetXml([['Name', 'Amount'], ['Ana', 5000], ['', null]]);
    expect(xml).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Name</t></is></c>'); // header style
    expect(xml).toContain('<c r="B2"><v>5000</v></c>');     // body number, unstyled
    expect(xml).toContain('<c r="A3"/>');                    // empty string → empty cell
    expect(xml).toContain('<c r="B3"/>');                    // null → empty cell
    expect(xml).toContain('<row r="2">');
    expect(xml).toContain('<cols>');                         // estimated column widths
  });
  test('header:false leaves the first row unstyled', () => {
    const xml = sheetXml([['Name']], { header: false });
    expect(xml).toContain('<c r="A1" t="inlineStr"><is><t xml:space="preserve">Name</t></is></c>');
  });
  test('an explicit { v, s } cell carries its own style index', () => {
    const xml = sheetXml([[{ v: 'Total', s: 'total' }, { v: 1200, s: 'moneyTotal' }]], { header: false });
    expect(xml).toContain('<c r="A1" s="4" t="inlineStr">'); // total → xf 4
    expect(xml).toContain('<c r="B1" s="7"><v>1200</v></c>'); // moneyTotal → xf 7
  });
  test('XML-special characters in strings are escaped', () => {
    const xml = sheetXml([['A & B <"\'>']], { header: false });
    expect(xml).toContain('A &amp; B &lt;&quot;&apos;&gt;');
    expect(xml).not.toContain('A & B <');
  });
});

describe('buildXlsx', () => {
  test('produces a ZIP (PK signature) carrying one worksheet part per sheet', () => {
    const bytes = buildXlsx([
      { name: 'Travellers', rows: [['Name'], ['Ana']] },
      { name: 'Booking history', rows: [['ID'], ['T1']] },
    ]);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes[0]).toBe(0x50); // 'P'
    expect(bytes[1]).toBe(0x4b); // 'K'
    // the zipped bytes should mention both worksheet parts and both sheet names
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('xl/worksheets/sheet1.xml');
    expect(text).toContain('xl/worksheets/sheet2.xml');
    expect(text).toContain('name="Travellers"');
    expect(text).toContain('name="Booking history"');
    expect(text).toContain('xl/styles.xml');          // styles part present
    expect(text).toContain('formatCode="#,##0"');     // money number format defined
  });
});
