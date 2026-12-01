export function browserGiftProgress(scope) {
  const keyFor = id => `slovesto:gift-progress:v1:${scope}:${id}`;
  return {
    load(id) { return JSON.parse(localStorage.getItem(keyFor(id)) ?? "null"); },
    save(id, progress) { localStorage.setItem(keyFor(id), JSON.stringify(progress)); },
    clear(id) { localStorage.removeItem(keyFor(id)); }
  };
}
