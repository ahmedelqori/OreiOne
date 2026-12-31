import { describe, expect, it } from 'vitest';
import { madeUp, maskAddress, maskPhone, maskText, phoneCheck, phoneShape, rightEmail } from './phones';

// Numbers here are made up, with zeros no operator gives out.
describe('phoneCheck', () => {
  it('knows a mobile from a landline', () => {
    expect(phoneCheck('+212 600 00 01 23')).toMatchObject({ state: 'mobile', country: 'Morocco' });
    expect(phoneCheck('00212520000123')).toMatchObject({ state: 'fixed' });
    expect(phoneCheck('+971 50 000 0123')).toMatchObject({ state: 'mobile' });
    expect(phoneCheck('+971 4 000 0123')).toMatchObject({ state: 'fixed' });
    expect(phoneCheck('+1 212 555 0123')).toMatchObject({ state: 'either' });
  });
  it('says what’s wrong with a number', () => {
    expect(phoneCheck('0600000123')).toMatchObject({ state: 'wrong', why: 'The country code is missing' });
    expect(phoneCheck('+2120600000123')).toMatchObject({ state: 'wrong', why: 'A 0 too many after the country code' });
    expect(phoneCheck('+21260000012')).toMatchObject({ state: 'wrong', why: 'Too short' });
    expect(phoneCheck('+3361555012345')).toMatchObject({ state: 'wrong', why: 'Too long' });
    expect(phoneCheck('no phone')).toMatchObject({ state: 'wrong' });
    expect(phoneCheck('  ')).toMatchObject({ state: 'none' });
    expect(phoneCheck('+212600000000')).toMatchObject({ state: 'madeup' });
    expect(phoneCheck('+212612345678')).toMatchObject({ state: 'madeup' });
  });
  it('doesn’t judge a country it has no rules for', () => {
    expect(phoneCheck('+99299555012')).toMatchObject({ state: 'either', country: '' });
    expect(phoneShape('992', 5).state).toBe('wrong');
  });
  it('keeps Italy’s 0, which belongs there', () => {
    expect(phoneCheck('+39 06 5550 1234')).toMatchObject({ state: 'fixed' });
  });
});

describe('masking', () => {
  it('hides numbers and addresses, in texts too', () => {
    expect(maskPhone('+212600000145')).toBe('+212 6•• •• 45');
    expect(maskAddress('sam@acme.example')).toBe('s••••@acme.example');
    expect(maskAddress('')).toBe('');
    expect(maskText('Recipient +212600000145 <sam@acme.example> refused, code 131026')).toBe('Recipient +212 6•• •• 45 <s••••@acme.example> refused, code 131026');
  });
});

it('spots made-up ends and wrong addresses', () => {
  expect(madeUp('212600000145')).toBe(false);
  expect(rightEmail('sam@acme.example')).toBe(true);
  expect(rightEmail('sam@acme')).toBe(false);
  expect(rightEmail('sam@acme.example,x@y.zz')).toBe(false);
});
