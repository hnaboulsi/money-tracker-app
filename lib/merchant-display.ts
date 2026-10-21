// The DB's generated display_name remains the primary mechanism. These display-only cases cover newer reference formats.
// Statement descriptors remain unchanged in the detail view.
export function merchantDisplay(name: string) {
  if (/^Spotify\s+P[A-Z0-9]{6,}$/i.test(name.trim())) return "Spotify";
  if (/^eBay\s+O\*\d[\d-]+$/i.test(name.trim())) return "eBay";
  if (/^Amazon\.com\s+Amzn\.com\/Bill\s+WA$/i.test(name.trim())) return "Amazon";
  return name;
}
