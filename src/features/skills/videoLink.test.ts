import { describe, expect, it } from 'vitest';
import { videoLink } from './videoLink';

describe('videoLink', () => {
  it.each([
    'javascript:alert(1)',
    ' JavaScript:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'δεν είναι διεύθυνση',
    '',
    null,
  ])('%j δεν γίνεται σύνδεσμος', (address) => {
    expect(videoLink(address)).toBeNull();
  });

  it.each([
    ['https://www.youtube.com/watch?v=abc', 'https://www.youtube.com/watch?v=abc'],
    ['http://example.com/lever', 'http://example.com/lever'],
    ['youtu.be/abc', 'https://youtu.be/abc'],
  ])('%s ανοίγει', (address, link) => {
    expect(videoLink(address)).toBe(link);
  });
});
