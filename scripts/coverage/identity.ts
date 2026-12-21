// The pinned instrumenter embeds this identity in runtime records, but omits it from lastFileCoverage.
export function instrumentationIdentity(code: string, name: string): string {
  const hash = /var hash = "([a-f0-9]{40})"/.exec(code)?.[1];
  if (!hash) throw Error('Missing Istanbul identity for ' + name);
  return hash;
}
