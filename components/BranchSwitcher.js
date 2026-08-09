"use client";
import { useRouter, usePathname, useSearchParams } from "next/navigation";

// Public branch switcher shown in the site header. Changing it reloads the
// current page with ?branch=<id> so the menu / popular items follow the choice.
// Only renders when there's more than one active branch.
export default function BranchSwitcher({ branches = [], current }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  if (!branches || branches.length < 2) return null;

  const onChange = (e) => {
    const id = e.target.value;
    const qs = new URLSearchParams(params.toString());
    qs.set("branch", id);
    router.push(`${pathname}?${qs.toString()}`);
  };

  return (
    <div className="hdr-branch">
      <svg className="hdr-branch-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" />
      </svg>
      <select value={current ?? ""} onChange={onChange} aria-label="Choose branch">
        {branches.map(b => (
          <option key={b.BranchId} value={b.BranchId}>{b.Name}</option>
        ))}
      </select>
    </div>
  );
}
