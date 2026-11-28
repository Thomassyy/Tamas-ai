import { useState } from "react";
import { LockKeyhole, LogIn } from "lucide-react";
import { TamasLogo } from "./TamasLogo";

interface AuthGateProps {
  onAuthenticated: () => void;
  configured: boolean;
}

export function AuthGate({ onAuthenticated, configured }: AuthGateProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ password }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Nem sikerült bejelentkezni.");
      setPassword("");
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kapcsolódási hiba.");
    } finally {
      setBusy(false);
    }
  }

  if (!configured) {
    return (
      <main className="min-h-dvh flex items-center justify-center bg-slate-50 dark:bg-slate-950 px-5 py-10">
        <section className="w-full max-w-lg rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 shadow-xl space-y-4">
          <div className="flex items-center gap-3"><TamasLogo size={44} /><h1 className="text-xl font-bold text-slate-900 dark:text-white">TAMÁS AI belépés beállítása</h1></div>
          <p className="text-sm text-slate-600 dark:text-slate-300">A szerveren még hiányzik a két titkos környezeti változó. A Render szolgáltatás Environment oldalán add hozzá:</p>
          <div className="rounded-xl bg-slate-100 dark:bg-slate-950 p-3 text-sm space-y-2">
            <p><strong>APP_PASSWORD</strong> – legalább 12 karakteres, egyedi belépési jelszó.</p>
            <p><strong>SESSION_SECRET</strong> – legalább 32 karakteres véletlenszerű titok.</p>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">Ezeket csak a Render Environment mezőibe írd be, ne küldd el chatben és ne tedd GitHubra. Mentés után indítsd újra a szolgáltatást.</p>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-dvh flex items-center justify-center bg-slate-50 dark:bg-slate-950 px-5 py-10">
      <form onSubmit={handleSubmit} className="w-full max-w-sm rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 shadow-xl space-y-6">
        <div className="text-center space-y-3">
          <div className="inline-flex rounded-2xl bg-violet-500/10 p-3">
            <TamasLogo size={52} />
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">TAMÁS AI</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Jelentkezz be a folytatáshoz.</p>
        </div>
        <label className="block space-y-2">
          <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Jelszó</span>
          <span className="relative block">
            <LockKeyhole className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Add meg a belépési jelszót"
              required
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 py-3 pl-10 pr-3 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-violet-500"
            />
          </span>
        </label>
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <button type="submit" disabled={!password || busy} className="w-full flex items-center justify-center gap-2 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white font-semibold py-3">
          <LogIn className="w-4 h-4" />
          {busy ? "Bejelentkezés..." : "Belépés"}
        </button>
      </form>
    </main>
  );
}
