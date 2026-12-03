/** For a number box: a value over the limit becomes the limit as it is typed; anything else (including a half typed "1.") is left alone. */
export function atMost(value: string, max: number): string {
  return Number(value) > max ? String(max) : value;
}
