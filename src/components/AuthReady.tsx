import type { ReactNode } from 'react';
import { useAuth } from '../contexts/AuthContext';

export default function AuthReady({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const { loading } = useAuth();
  return loading ? fallback : children;
}
