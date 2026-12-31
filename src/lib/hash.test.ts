import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bytesOf, fromBase64, md5, sha1, sha256, sha512, textOf, toBase64 } from './hash';

describe('hashes', () => {
  it('gives what the platform’s own do, at every length around a block', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 111, 112, 127, 128, 129, 300]) {
      const b = bytesOf('é'.repeat(n % 7) + 'a'.repeat(n));
      const real = (alg: string) => createHash(alg).update(b).digest('hex');
      expect([md5(b), sha1(b), sha256(b), sha512(b)], String(n)).toEqual([real('md5'), real('sha1'), real('sha256'), real('sha512')]);
    }
  });
  it('gives the documentation’s results for AMPscript', () => {
    const text = 'This is a string of text.';
    expect(md5(bytesOf(text))).toBe('7ccb47715d465a9e6a2b7d3c0441da80');
    expect(md5(bytesOf(text, 'UTF-16'))).toBe('3251ab3b9d54f085f6b57aa3bc134c3c');
    expect(sha256(bytesOf(text))).toBe('99d1f7b534824f35dffa18c3b728ecb00c4585ba9d7c9b26205424f8f28eff8e');
    expect(sha256(bytesOf(text, 'UTF-16'))).toBe('84b87f1ae08610f97a0bb6c228dd2289a54203c23ee2af17d617a1c1b4a0ab1a');
  });
  it('goes to Base64 and back', () => {
    expect(toBase64(bytesOf('6dn28uqxocqu'))).toBe('NmRuMjh1cXhvY3F1');
    expect(textOf(fromBase64('NmRuMjh1cXhvY3F1')!)).toBe('6dn28uqxocqu');
    expect(textOf(fromBase64(toBase64(bytesOf('Tomás 関東')))!)).toBe('Tomás 関東');
    expect(fromBase64('é')).toBeNull();
  });
});
