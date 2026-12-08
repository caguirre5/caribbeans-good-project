import { auth } from '../firebase/firebase';

export async function saveFarmCatalog(catalog: { farms: unknown[] }) {
  if (!auth.currentUser) throw new Error('Please sign in to save farms.');
  const token = await auth.currentUser.getIdToken();
  const response = await fetch(`${import.meta.env.VITE_FULL_ENDPOINT}/resourcelibray/uploadfarms`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ fileContent: JSON.stringify(catalog) }),
  });
  if (!response.ok) {
    if (response.status === 404) throw new Error('Farm saving is not available on the server yet. Update the backend before trying again.');
    throw new Error(await response.text() || 'Could not save the farm catalog. Please try again.');
  }
}
