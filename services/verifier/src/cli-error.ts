/** stderr text for a CLI failure, including on-chain logs when the RPC attached them. */
export function formatCliError(err: unknown): string {
  if (!(err instanceof Error)) {
    return String(err);
  }
  const logs = (err as Error & { logs?: string[] }).logs;
  if (logs === undefined || logs.length === 0) {
    return err.message;
  }
  return `${err.message}\n${logs.join("\n")}`;
}
