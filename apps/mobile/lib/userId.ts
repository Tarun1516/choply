// The id shown to a cook for support: "user_" and the first eight characters of
// their account id. Short enough to read out, and no raw identifier on screen.
export function displayUserId(id: string): string {
  return `user_${id.replace(/^user_/, '').replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toLowerCase()}`;
}
