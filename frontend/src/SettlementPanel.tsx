import { formatCash, type CouponBeat, type DemoView, type SettlementView } from "./chain";
import "./SettlementPanel.css";

/**
 * The cash leg as one table: a row per coupon and a last row for the
 * principal. The figure above it is what the investor has received so far.
 */
export function SettlementPanel({ view }: { view: DemoView | null }) {
  const settlement = view?.settlement ?? null;
  if (view === null || settlement === null) {
    return null;
  }
  const units = Number(view.investor.amount);
  const principal = settlement.redeemed ? settlement.principalPaid : settlement.faceValue * units;
  const remaining = settlement.maturity - view.clock;

  return (
    <section className="cash" aria-label="이자와 원금">
      <h2>이자 · 원금</h2>
      <div className="cash-head">
        <p className="cash-received" aria-live="polite">
          <span className="k">투자자 수령액</span>
          <b>{formatCash(settlement.investorCash)}</b>
        </p>
        <p className="cash-terms">
          액면 {formatCash(settlement.faceValue)} / 단위 · 만기 {formatUnix(settlement.maturity)} ·{" "}
          {settlement.matured ? "만기 경과" : `만기까지 ${remaining}초`}
        </p>
      </div>

      <table className="supply-table cash-table">
        <thead>
          <tr>
            <th scope="col">항목</th>
            <th scope="col" className="num">
              금리
            </th>
            <th scope="col" className="num">
              단위당
            </th>
            <th scope="col" className="num">
              금액
            </th>
            <th scope="col">상태</th>
          </tr>
        </thead>
        <tbody>
          {settlement.coupons.map((coupon) => (
            <tr key={coupon.periodIndex}>
              <th scope="row">기간 {coupon.periodIndex} 이자</th>
              <td className="num">{coupon.rateBps} bp</td>
              <td className="num">{formatCash(coupon.perUnit)}</td>
              <td className="num">{formatCash(coupon.funded)}</td>
              <td>{couponStatus(coupon)}</td>
            </tr>
          ))}
          {dueRow(settlement)}
          <tr>
            <th scope="row">원금</th>
            <td className="num">—</td>
            <td className="num">{formatCash(settlement.faceValue)}</td>
            <td className="num">{formatCash(principal)}</td>
            <td>{principalStatus(settlement)}</td>
          </tr>
        </tbody>
      </table>
      <p className="hint">
        지급 토큰은 이 데모가 만든 원화 대역 토큰이며 실제 원화나 스테이블코인이 아닙니다. 투자자는 채권
        단위를 받을 때 대금을 내지 않았습니다.
      </p>
    </section>
  );
}

/** The cranked period that has no pool yet: what 이자 지급 will pay. */
function dueRow(settlement: SettlementView) {
  const index = settlement.couponDue;
  if (index === null || settlement.coupons.some((coupon) => coupon.periodIndex === index)) {
    return null;
  }
  return (
    <tr className="cash-due">
      <th scope="row">기간 {index} 이자</th>
      <td className="num">—</td>
      <td className="num">—</td>
      <td className="num">
        {settlement.couponDueAmount === null ? "—" : formatCash(settlement.couponDueAmount)}
      </td>
      <td>지급 대기</td>
    </tr>
  );
}

function couponStatus(coupon: CouponBeat): string {
  return coupon.investorPaid ? "지급 완료" : "지급 대기";
}

function principalStatus(settlement: SettlementView): string {
  if (settlement.redeemed) {
    return "상환 완료 · 채권 소각";
  }
  return settlement.matured ? "만기 경과 · 상환 대기" : "만기 전";
}

function formatUnix(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(".000Z", "Z");
}
