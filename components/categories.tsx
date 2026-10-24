import { db, must } from "@/lib/supabase";

// Your own categories, most used first. CategoryInput offers them as choices; any input with list="categories" can also use them.
export async function Categories() {
  const rows = must(
    await (await db()).from("category_counts").select("category").order("n", { ascending: false }),
  );
  return (
    <datalist id="categories">
      {rows.map((r) => (
        <option key={r.category} value={r.category} />
      ))}
    </datalist>
  );
}
