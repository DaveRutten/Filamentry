/**
 * Offers a just-set password to the browser's password manager. A single-page app never navigates
 * after its forms, so browsers often miss the moment to ask; Chrome and Edge show their "Save password?"
 * prompt for an explicit `navigator.credentials.store`. Extensions such as Bitwarden watch the form submit
 * instead, which is why the forms also carry plain name/id attributes. Never throws.
 */
export async function offerToSave(username: string, password: string, name?: string): Promise<void> {
  try {
    const Ctor = (window as unknown as { PasswordCredential?: new (d: { id: string; password: string; name?: string }) => Credential }).PasswordCredential;
    if (!Ctor || !navigator.credentials?.store) return;
    await navigator.credentials.store(new Ctor({ id: username, password, name }));
  } catch {
    /* not supported or refused: nothing to do */
  }
}
