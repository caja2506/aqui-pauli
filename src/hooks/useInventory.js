import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';

// Las variantes son subcolecciones. Escuchar solo el grupo elegido, sin reabrir
// las consultas al buscar por texto, cambiar columnas o filtrar cantidades.
export default function useInventory(products) {
  const selection = JSON.stringify(products.map(p => p.id));
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState({});
  useEffect(() => {
    const ids = JSON.parse(selection);
    if (!ids.length) return;
    let closed = false;
    const variants = Object.create(null);
    const pending = new Set(ids);
    const fail = () => {
      if (closed) return;
      closed = true;
      setSnapshot({ selection, attempt, error: true });
    };
    const timeout = setTimeout(fail, 20000);
    const unsubscribe = ids.map(id => onSnapshot(collection(db, 'products', id, 'variants'), result => {
      if (closed) return;
      variants[id] = result.docs.map(d => ({ ...d.data(), id: d.id }))
        .sort((a, b) => (a.order || 0) - (b.order || 0));
      pending.delete(id);
      if (pending.size) return;
      clearTimeout(timeout);
      setSnapshot({ selection, attempt, variants: { ...variants } });
    }, fail));
    return () => {
      closed = true;
      clearTimeout(timeout);
      unsubscribe.forEach(stop => stop());
    };
  }, [selection, attempt]);
  if (!products.length) return { variants: {} };
  if (snapshot.selection !== selection || snapshot.attempt !== attempt) return { loading: true };
  return { ...snapshot, retry: () => setAttempt(n => n + 1) };
}

// Firestore comparte esta escucha con la del perfil de la sesión.
export function useInventoryView(uid) {
  const [profile, setProfile] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => onSnapshot(doc(db, 'users_roles', uid),
    result => setProfile({ uid, attempt, saved: result.data()?.inventoryView }),
    () => setProfile({ uid, attempt, error: true }),
  ), [uid, attempt]);
  if (profile?.uid !== uid || profile.attempt !== attempt) return { loading: true };
  return { ...profile, retry: () => setAttempt(n => n + 1) };
}
