import {createContext, useContext} from 'react';
import type {Account} from './api/client';

export const Session = createContext<Account | null>(null);
export function useAccount() {
  const user = useContext(Session);
  if (!user) throw new Error('No signed-in account');
  return user;
}
