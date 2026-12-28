export function formatTpl(
  template: string,
  ...values: ReadonlyArray<string | number>
): string {
  let out = template;
  for (let i = 0; i < values.length; i += 1) {
    out = out.replaceAll(`{${i}}`, String(values[i] ?? ""));
  }
  return out;
}
