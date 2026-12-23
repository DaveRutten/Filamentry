/** One shared server-sent event stream (/api/events) for the whole app. Opens with the first subscriber, closes with the last. */
type Listener = (data: unknown) => void;

let source: EventSource | null = null;
const listeners = new Map<string, Set<Listener>>();
const attached = new Set<string>();

function attach(name: string): void {
  if (!source || attached.has(name)) return;
  attached.add(name);
  source.addEventListener(name, (ev) => {
    let data: unknown = null;
    try {
      data = JSON.parse((ev as MessageEvent<string>).data);
    } catch {
      return;
    }
    for (const fn of listeners.get(name) ?? []) fn(data);
  });
}

export function subscribe(name: string, fn: Listener): () => void {
  if (!source) {
    source = new EventSource("/api/events");
    attached.clear();
  }
  let set = listeners.get(name);
  if (!set) listeners.set(name, (set = new Set()));
  set.add(fn);
  attach(name);
  return () => {
    set.delete(fn);
    if ([...listeners.values()].every((s) => s.size === 0)) {
      source?.close();
      source = null;
      attached.clear();
    }
  };
}
