// /provider/reviews/<id>, the address of one review (the Workshop app's "Flag or request mediation" link opens it):
// the provider layout redirects to the inbox with the review chosen (?r=, providerRouteOf) before this page renders.
// The file must exist, because Next runs the layout only for an address that has a page (PP9).
import { notFound } from 'next/navigation';

export default function ReviewAddressPage() {
  notFound();
}
