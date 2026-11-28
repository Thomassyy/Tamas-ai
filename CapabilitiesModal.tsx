import { X, CheckCircle2, Info, MessageSquare, BookOpen, FileText, Volume2, Mic, History } from "lucide-react";
import { TamasLogo } from "./TamasLogo";

interface CapabilitiesModalProps {
  open: boolean;
  onClose: () => void;
}

const FREE_FEATURES = [
  {
    icon: MessageSquare,
    title: "Magyar nyelvű AI-beszélgetés és kérdés-válasz",
    desc: "Természetes, gyors válaszok magyarul hétköznapi kérdésekre, tanuláshoz és ötleteléshez.",
    color: "text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60",
  },
  {
    icon: BookOpen,
    title: "Mesék és történetek írása",
    desc: "Személyre szabott esti mesék, kalandok és kreatív történetek bármilyen témában.",
    color: "text-violet-600 dark:text-violet-400 bg-violet-50 dark:bg-violet-950/60",
  },
  {
    icon: FileText,
    title: "Dokumentumok feltöltése és elemzése",
    desc: "PDF, TXT, MD, CSV, JSON fájlok és képek feldolgozása, összegzése és áttekintése.",
    color: "text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/60",
  },
  {
    icon: Volume2,
    title: "Válaszfelolvasás magyar férfihanggal",
    desc: "Választható mélyebb vagy barátságos férfihang, valamint beépített böngészőhang-tartalék.",
    color: "text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60",
  },
  {
    icon: Mic,
    title: "Hangos beszéd és diktálás",
    desc: "Beszélj magyarul a mikrofonba, a TAMÁS AI pedig szöveggé alakítja a kérdésedet.",
    color: "text-violet-600 dark:text-violet-400 bg-violet-50 dark:bg-violet-950/60",
  },
  {
    icon: History,
    title: "Beszélgetési előzmények mentése",
    desc: "A beszélgetéseid automatikusan mentésre kerülnek a készülékeden, bármikor visszakereshetők.",
    color: "text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/60",
  },
];

export function CapabilitiesModal({ open, onClose }: CapabilitiesModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="capabilities-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 sm:p-7"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3.5">
            <TamasLogo size={42} />
            <div>
              <h2
                id="capabilities-modal-title"
                className="text-xl font-semibold text-slate-900 dark:text-white"
              >
                TAMÁS AI képességek
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                Ingyenesen használható alapváltozat áttekintése
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Ablak bezárása"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Ingyenesen elérhető funkciók
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {FREE_FEATURES.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 flex items-start gap-3"
                >
                  <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${item.color}`}>
                    <Icon className="w-4.5 h-4.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                        {item.title}
                      </p>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="mt-5 p-4 rounded-xl bg-orange-50/80 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-900/60 flex items-start gap-3">
          <Info className="w-5 h-5 text-orange-600 dark:text-orange-400 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Képek készítése (jelenleg nem aktív)
            </p>
            <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 mt-1 leading-relaxed">
              A képgeneráló AI-modellek használata fizetős API-kapcsolatot igényel. A TAMÁS AI ingyenes alapváltozata nem aktivál fizetős szolgáltatást és nem kér bankkártyaadatokat, ezért a képgenerálás funkció itt nem érhető el. Képeket viszont feltölthetsz elemzésre.
            </p>
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-700 hover:to-violet-700 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Rendben, folytatom
          </button>
        </div>
      </div>
    </div>
  );
}
