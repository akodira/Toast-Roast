"use client";
import { useEffect, useMemo, useState } from "react";
import AdminShell from "../../AdminShell";

const fmt = (n) => n.toFixed(2);

export default function NewStaffOrderPage() {
  const [tables, setTables] = useState([]);
  const [tableId, setTableId] = useState("");
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [categories, setCategories] = useState([]);
  const [items, setItems] = useState([]);
  const [settings, setSettings] = useState({ currency: "EGP" });
  const [cat, setCat] = useState(null);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState({});
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null); // { orderNumber, pin } after a successful submit

  useEffect(() => { loadTables(); }, []);

  const loadTables = async () => {
    const [tRes, bRes] = await Promise.all([
      fetch("/api/admin/tables").then(r => r.json()),
      fetch("/api/admin/current-branch").then(r => r.json()),
    ]);
    setTables(tRes.tables || []);
    const branchId = bRes.current || bRes.branches?.[0]?.BranchId;
    if (branchId) {
      const m = await fetch(`/api/public/menu?branch=${branchId}`).then(r => r.json());
      setCategories(m.categories || []);
      setItems(m.items || []);
      setSettings(m.settings || { currency: "EGP" });
    }
  };

  const itemById = useMemo(() => Object.fromEntries(items.map(i => [i.MenuItemId, i])), [items]);
  const cartLines = Object.entries(cart).filter(([, q]) => q > 0).map(([id, q]) => {
    const it = itemById[id];
    return { ...it, qty: q, total: it.Price * q };
  });
  const subtotal = cartLines.reduce((s, l) => s + l.total, 0);
  const setQty = (id, d) => setCart(c => ({ ...c, [id]: Math.max(0, Math.min(99, (c[id] || 0) + d)) }));

  const term = search.trim().toLowerCase();
  const searching = term.length > 0;
  const shown = items.filter(i =>
    i.IsAvailable && (searching
      ? i.Name.toLowerCase().includes(term) || (i.Description || "").toLowerCase().includes(term)
      : i.CategoryId === cat)
  );

  const table = tables.find(t => String(t.TableId) === String(tableId));
  const needsRegistration = table && !table.OccupiedBy;

  const reset = () => {
    setTableId(""); setGuestName(""); setGuestPhone(""); setCart({}); setSearch(""); setCat(null); setDone(null);
    loadTables();
  };

  const submit = async () => {
    setErr("");
    if (!tableId) return setErr("Please select a table.");
    if (needsRegistration && (!guestName.trim() || !guestPhone.trim())) return setErr("This table isn't registered — enter the customer's name and phone.");
    if (cartLines.length === 0) return setErr("Add at least one item.");
    setBusy(true);
    try {
      const res = await fetch("/api/admin/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tableId,
          name: needsRegistration ? guestName.trim() : undefined,
          phone: needsRegistration ? guestPhone.trim() : undefined,
          items: cartLines.map(l => ({ menuItemId: l.MenuItemId, quantity: l.qty })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Something went wrong.");
      setDone({ orderNumber: data.orderNumber, pin: data.pin });
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  if (done) {
    return (
      <AdminShell>
        <h1>New Order for Customer</h1>
        <div className="card" style={{ maxWidth: 480 }}>
          <p className="ok-msg" style={{ marginBottom: "1rem" }}>Order <strong>{done.orderNumber}</strong> submitted.</p>
          {done.pin && (
            <p style={{ marginBottom: "1rem" }}>
              This table was just registered — its PIN is <strong style={{ fontSize: "1.3rem", letterSpacing: ".15rem" }}>{done.pin}</strong>.
              Give this to the guest — they'll need it to order again themselves or join from another phone.
            </p>
          )}
          <button className="btn" onClick={reset}>Place Another Order</button>
        </div>
      </AdminShell>
    );
  }

  return (
    <AdminShell>
      <h1>New Order for Customer</h1>
      <p style={{ color: "var(--muted)", marginBottom: "1.2rem" }}>
        For any table — registered or not. No table PIN needed, since you're signed in as staff.
      </p>
      {err && <p className="err" role="alert">{err}</p>}

      <div className="field" style={{ maxWidth: 380, marginBottom: "1rem" }}>
        <label htmlFor="staff-table">Table</label>
        <select id="staff-table" value={tableId} onChange={e => setTableId(e.target.value)}>
          <option value="">Select a table…</option>
          {tables.map(t => (
            <option key={t.TableId} value={t.TableId}>
              Table {t.Name}{t.OccupiedBy ? ` — ${t.OccupiedName || "Guest"}` : " — free (not registered)"}
            </option>
          ))}
        </select>
      </div>

      {needsRegistration && (
        <div className="card" style={{ maxWidth: 420, marginBottom: "1.2rem" }}>
          <p style={{ fontSize: ".85rem", color: "var(--muted)", marginBottom: ".8rem" }}>
            Table {table.Name} isn't registered yet — enter the customer's details to register it and start their order.
          </p>
          <div className="field">
            <label htmlFor="guest-name">Customer Name</label>
            <input id="guest-name" value={guestName} onChange={e => setGuestName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="guest-phone">Phone</label>
            <input id="guest-phone" type="tel" value={guestPhone} onChange={e => setGuestPhone(e.target.value)} />
          </div>
        </div>
      )}

      {table && (
        <>
          <input
            className="search-box"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search the menu…"
            aria-label="Search menu items"
            style={{ marginBottom: "1rem" }}
          />
          {!searching && (
            <div className="field" style={{ maxWidth: 360, marginBottom: "1rem" }}>
              <label htmlFor="staff-cat">Category</label>
              <select id="staff-cat" value={cat || ""} onChange={e => setCat(+e.target.value)}>
                <option value="">Select a category…</option>
                {categories.map(c => <option key={c.CategoryId} value={c.CategoryId}>{c.Name}</option>)}
              </select>
            </div>
          )}

          {(searching || cat) && (
            <div className="menu-grid" style={{ marginBottom: "1rem" }}>
              {shown.map(i => (
                <div className="menu-line" key={i.MenuItemId}>
                  <span className="nm">{i.Name}</span>
                  <span className="dots" />
                  <span className="pr">{fmt(i.Price)}</span>
                  <span className="qty-ctl">
                    <button onClick={() => setQty(i.MenuItemId, -1)} aria-label={`Remove one ${i.Name}`}>−</button>
                    <span>{cart[i.MenuItemId] || 0}</span>
                    <button onClick={() => setQty(i.MenuItemId, 1)} aria-label={`Add one ${i.Name}`}>+</button>
                  </span>
                </div>
              ))}
            </div>
          )}

          {cartLines.length > 0 && (
            <div className="card" style={{ maxWidth: 480, marginBottom: "1.2rem" }}>
              <h3 style={{ marginBottom: ".8rem" }}>Order for Table {table.Name}</h3>
              {cartLines.map(l => (
                <div key={l.MenuItemId} style={{ display: "flex", justifyContent: "space-between", fontSize: ".9rem", marginBottom: ".3rem" }}>
                  <span>{l.qty}× {l.Name}</span><span>{fmt(l.total)}</span>
                </div>
              ))}
              <p style={{ fontWeight: 600, marginTop: ".6rem" }}>Subtotal: {fmt(subtotal)} {settings.currency}</p>
            </div>
          )}

          <button className="btn" onClick={submit} disabled={busy || cartLines.length === 0}>
            {busy ? "Submitting…" : "Submit Order"}
          </button>
        </>
      )}
    </AdminShell>
  );
}
