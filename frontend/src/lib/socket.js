// One Socket.IO connection per signed-in tab. The session cookie authenticates it.
import { useEffect, useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';

let socket = null;
const listeners = new Set();
const notify = () => { for (const fn of listeners) fn(); };
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export function connectSocket() {
  if (socket) return socket;
  socket = io({ path: '/socket.io', withCredentials: true, transports: ['websocket', 'polling'], reconnectionDelayMax: 15_000 });
  notify();
  return socket;
}

export function disconnectSocket() {
  if (!socket) return;
  socket.disconnect();
  socket = null;
  notify();
}

export const getSocket = () => socket;

/** Reactive handle to the active socket, so subscribers attach even if mounted before connectSocket(). */
export const useSocket = () => useSyncExternalStore(subscribe, getSocket, () => null);

/** Subscribe to a server event for the lifetime of a component. */
export function useSocketEvent(event, handler) {
  const active = useSocket();
  useEffect(() => {
    if (!active) return undefined;
    active.on(event, handler);
    return () => { active.off(event, handler); };
  }, [active, event, handler]);
}
