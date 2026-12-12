// Any localized path that matches no route: the 404 of [locale]/not-found.tsx inside the root layout (lang/dir kept).
import { notFound } from 'next/navigation';

export default function Missing() {
  notFound();
}
