import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { CourierPanel } from "../app/components/CourierPanel";
import type { CourierCard, DeliveryRow } from "../app/modules/delivery/delivery.server";

const base: DeliveryRow = {
  id: "11111111-1111-1111-1111-111111111111", order_id: "o", seller_order_id: "s", store_id: "st", status: "arrived", courier_id: "c",
  pickup_lat: 8.995, pickup_lng: 38.786, drop_lat: 9.03, drop_lng: 38.752, distance_km: 5.2, fee_minor: 12800,
  seller_handed_at: "2026-12-07T10:00:00Z", courier_picked_at: "2026-12-07T10:01:00Z", fee_received_at: null,
  last_lat: 9.02, last_lng: 38.76, last_location_at: "2026-12-07T10:20:00Z", created_at: "2026-12-07T09:00:00Z",
  fee_method: null, tip_minor: 0, fee_paid_online_at: null, payout_status: "none",
};
const card: CourierCard = {
  courier_id: "c", full_name: "Kebede Alemu", phone: "+251911000111", city: "Addis Ababa", vehicle: "motorbike", id_last4: "6789",
  photo_path: "c/face.jpg", photo_url: null, rating_sum: 9, rating_count: 2, deliveries_done: 12, payout_method: "telebirr",
  payout_provider_name: null, payout_account_name: "Kebede Alemu", payout_account_number: "0911000111",
};
const render = (el: React.ReactNode) => {
  const Stub = createRoutesStub([{ path: "/", Component: () => <>{el}</> }]);
  return renderToString(<Stub initialEntries={["/"]} />).replace(/<!-- -->/g, "").replace(/\u00a0/g, " ");
};

describe("courier box", () => {
  it("buyer: receive and choose how to pay, with tips; online only when available", () => {
    const html = render(<CourierPanel role="buyer" delivery={base} card={card} myRating={null} />);
    expect(html).toContain("How do you pay the courier?");
    expect(html).toContain("Cash");
    expect(html).toContain("Transfer to courier");
    expect(html).not.toContain("💳 Online");
    expect(html).toContain("No tip");
    expect(html).toContain("ETB 128.00");
    expect(render(<CourierPanel role="buyer" delivery={base} card={card} myRating={null} onlineFee />)).toContain("💳 Online");
  });
  it("buyer: chose online but hasn't paid yet → pay button and other ways", () => {
    const html = render(<CourierPanel role="buyer" delivery={{ ...base, status: "delivered", fee_method: "online", tip_minor: 2000 }} card={card} myRating={null} onlineFee />);
    expect(html).toContain("/pay/delivery/11111111-1111-1111-1111-111111111111");
    expect(html).toContain("Pay ETB 148.00 online");
    expect(html).toContain("Pay another way");
  });
  it("seller: courier has the items → Shipped with the courier", () => {
    const html = render(<CourierPanel role="seller" delivery={{ ...base, status: "accepted", seller_handed_at: null }} card={card} myRating={null} />);
    expect(html).toContain("Kebede Alemu says they received the items");
    expect(html).toContain("Shipped with Kebede Alemu");
  });
});
