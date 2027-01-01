// Predvolené veličiny domu. Pevné id, aby ich dva telefóny nezaložili dvakrát.
const at = "2026-12-27T00:00:00.000Z";
const q = (n, fields) => ({ id: `d0000000-0000-4000-8000-00000000000${n}`, createdAt: at, createdBy: "appka", updatedAt: at, updatedBy: "appka", ...fields });

export const emptyHome = () => ({
  schemaVersion: 1,
  quantities: [
    q(1, { name: "Elektrina", unit: "kWh", icon: "⚡", kind: "pocitadlo" }),
    q(2, { name: "Plyn", unit: "m³", icon: "🔥", kind: "pocitadlo" }),
    q(3, { name: "Soľ do zmäkčovača", unit: "kg", icon: "🧂", kind: "davka" }),
  ],
  readings: [],
  bills: [],
});
