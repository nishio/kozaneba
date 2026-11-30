// An in-memory Firestore for the board-switching save tests. It imports no
// application code, so that test files can load it from their vi.mock
// factories (vi.mock must be hoisted in the test file itself).
//
// Hold the next server read independently on each board. A successful read
// sees the document at release. No test changes that document between the
// read and its commit. A rejected read represents a final transaction error.
// The commit of the next save can be held separately (commit_gates).
import type { DocData } from "../FirebaseShortTypename";

type Ref = { id: string };
type Transaction = {
  get: (ref: Ref) => Promise<unknown>;
  set: (ref: Ref, doc: DocData) => void;
};

export const documents = new Map<string, DocData>();
export const listeners = new Map<string, (snap: unknown) => void>();
export const gates = new Map<string, Promise<void>>();
// Hold the commit (after the transaction body has run) of the next save.
export const commit_gates = new Map<string, Promise<void>>();
export const attempts: string[] = [];

export const db = {
  collection: () => ({
    doc: (id: string) => ({
      id,
      onSnapshot: (listener: (snap: unknown) => void) => {
        listeners.set(id, listener);
        return () => listeners.delete(id);
      },
    }),
    add: async (doc: DocData) => {
      documents.set("B", doc);
      return { id: "B" };
    },
  }),
  async runTransaction<T>(fn: (t: Transaction) => Promise<T>) {
    const writes = new Map<string, DocData>();
    let read_id = "";
    const result = await fn({
      get: async ({ id }) => {
        attempts.push(id);
        read_id = id;
        const gate = gates.get(id);
        gates.delete(id);
        await gate;
        const doc = documents.get(id);
        return { exists: doc !== undefined, data: () => doc };
      },
      set: ({ id }, doc) => {
        writes.set(id, doc);
      },
    });
    const commit_gate = commit_gates.get(read_id);
    commit_gates.delete(read_id);
    await commit_gate;
    for (const [id, doc] of writes) documents.set(id, doc);
    return result;
  },
};

export const auth = {
  currentUser: { uid: "me" },
  onAuthStateChanged: () => () => {},
};
