import { createContext } from 'react';

export const LoadingScreenContext = createContext<(() => () => void) | null>(null);
