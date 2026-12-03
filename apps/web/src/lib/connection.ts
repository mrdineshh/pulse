import { create } from 'zustand';

/** True while reads are being retried because the server is restarting or the network is not answering (set by the api client). */
export const useConnectionStore = create<{ trouble: boolean; set: (v: boolean) => void }>((set) => ({
  trouble: false,
  set: (trouble) => set({ trouble }),
}));
