"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import AdminShell from "../../AdminShell";

const fmt = (n) => n.toFixed(2);

export default function NewStaffOrderPage() {
  const router = useRouter();
  const [tables, setTables] = useState([]);
  const [tableId, setTableId] = useState("");
  const [categories, setCategories] = useState([]);
  const [items, setItems] = useState([]);
  const [settings, setSettings] = useState({ currency: "EGP" });
  const [cat, setCat] = useState(null);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState({});
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const [tRes, bRes] = await Promise.all([
        fetch("/api/admin/tables").then(r => r.json()),
        fetch("/api/admin/current-branch").then(r => r.json()),
      ]);
      setTables((tRes.tables || []).filter(t => t.OccupiedBy));
      const branchId = bRes.current || bRes.branches?.[0]?.BranchId;
      if (branchId) {
        const m = await fetch(`/api/public/menu?branch=${branchId}`).then(r => r.json());
        setCategories(m.categories || []);
        setItems(m.items || []);
        setSettings(m.settings || { currency: "EGP" });
      }
    })();
  }, []);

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

  const submit = async () => {
    setErr("");
    if (!tableId) return setErr("Please select a table.");
    if (cartLines.length === 0) return setErr("Add at least one item.");
    setBusy(true);
    try {
      const res = await fetch("/api/admin/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tableId, items: cartLines.map(l => ({ menuItemId: l.MenuItemId, quantity: l.qty })) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Something went wrong.");
      router.push("/admin/orders");
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <AdminShell>
      <h1>New Order for Customer</h1>
      <p style={{ color: "var(--muted)", marginBottom: "1.2rem" }}>
        For a table that's already registered — no table PIN needed, since you're signed in as staff.
      </p>
      {err && <p className="err" role="alert">{err}</p>}

      <div className="field" style={{ maxWidth: 380, marginBottom: "1.4rem" }}>
        <label htmlFor="staff-table">Table</label>
        <select id="staff-table" value={tableId} onChange={e => setTableId(e.target.value)}>
          <option value="">Select an occupied table…</option>
          {tables.map(t => <option key={t.TableId} value={t.TableId}>Table {t.Name} — {t.OccupiedName || "Guest"}</option>)}
        </select>
        {tables.length === 0 && <p style={{ fontSize: ".82rem", color: "var(--muted)", marginTop: ".4rem" }}>No occupied tables right now — a table has to be registered (via /portal or Tables) before staff can add an order to it.</p>}
      </div>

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
