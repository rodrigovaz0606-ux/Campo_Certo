import { useEffect, useRef, useState } from "react";
import { Sprout, LayoutDashboard, Users, Tractor, UserRound, Upload, LogOut, FileText, X, Menu, PanelLeftClose, PanelLeftOpen, UserCog, BarChart3, TableProperties, Landmark, LayoutGrid, ImagePlus, Trash2 } from "lucide-react";
import { CompanySwitcher } from "./CompanyControls";
import { api } from "./api";
import { ThemeToggle, GlobalProgress } from "./components";
import { UserManagement } from "./pages/Users";
import { Dashboard } from "./pages/Dashboard";
import { Crud } from "./pages/Registry";
import { Importer } from "./pages/Importer";
import { Conference } from "./pages/Conference";
import { AnnualSummary } from "./pages/AnnualSummary";
import { CattleSummary } from "./pages/CattleSummary";
import { Sped } from "./pages/Sped";

export const nav = [
  ["dashboard", "Visão geral", LayoutDashboard],
  ["producers", "Produtores", Users],
  ["farms", "Fazendas", Tractor],
  ["participants", "Participantes", UserRound],
  ["import", "Importar notas", Upload],
  ["conference", "Conferência", FileText],
  ["annual-summary", "Resumo anual", TableProperties],
  ["cattle-summary", "Estoque de animais", BarChart3],
  ["sped", "SPED ICMS", Landmark],
];

// Cada tela tem um endereço próprio (#/conferencia...), então F5, favoritos e o "voltar" do navegador funcionam.
export const routes = {
  dashboard: "", producers: "produtores", farms: "fazendas", participants: "participantes", import: "importar",
  conference: "conferencia", "annual-summary": "resumo-anual", "cattle-summary": "estoque-animais", sped: "sped-icms", users: "usuarios",
};

export const hashSlug = () => decodeURIComponent(location.hash.replace(/^#\/?/, ""));

export const pageFromHash = () => Object.keys(routes).find((id) => routes[id] === hashSlug()) || "dashboard";

// Reduz a imagem escolhida a um quadrado de 192px (recorte central), para guardar leve no cadastro.
const squareImage = file => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 192;
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 192, 192);
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 192, 192);
    URL.revokeObjectURL(url);
    resolve(canvas.toDataURL("image/jpeg", 0.86));
  };
  image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Não consegui abrir essa imagem.")); };
  image.src = url;
});

// Usuário no rodapé da barra lateral: clicando abre o menu para trocar ou remover a foto.
function AccountMenu({ user }) {
  const [avatar, setAvatar] = useState(null), [menuOpen, setMenuOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const fileInput = useRef(null), box = useRef(null);
  useEffect(() => { api("/me/avatar").then(result => setAvatar(result.avatar)).catch(() => {}); }, [user.id]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = event => { if (box.current && !box.current.contains(event.target)) setMenuOpen(false); };
    const escape = event => event.key === "Escape" && setMenuOpen(false);
    document.addEventListener("mousedown", close); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", escape); };
  }, [menuOpen]);
  const choose = async event => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true); setError("");
    try {
      if (!file.type.startsWith("image/")) throw new Error("Escolha um arquivo de imagem.");
      const result = await api("/me/avatar", { method: "PUT", body: JSON.stringify({ avatar: await squareImage(file) }) });
      setAvatar(result.avatar); setMenuOpen(false);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true); setError("");
    try { await api("/me/avatar", { method: "DELETE" }); setAvatar(null); setMenuOpen(false); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  return <div className="account-wrap" ref={box}>
    <button type="button" className="account" data-tip={`${user.name} · ${user.email}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => { setMenuOpen(value => !value); setError(""); }}>
      <div className={`avatar${avatar ? " has-photo" : ""}`}>{avatar ? <img src={avatar} alt="" /> : user.name.slice(0, 2).toUpperCase()}</div>
      <div className="side-label">
        <b>{user.name}</b>
        <small>{user.email}</small>
      </div>
    </button>
    {menuOpen && <div className="account-menu" role="menu">
      <button type="button" role="menuitem" disabled={busy} onClick={() => fileInput.current?.click()}><ImagePlus />{busy ? "Enviando..." : "Personalizar foto"}</button>
      {avatar && <button type="button" role="menuitem" disabled={busy} onClick={remove}><Trash2 />Remover foto</button>}
      {error && <small className="account-menu-error">{error}</small>}
    </div>}
    <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={choose} />
  </div>;
}

export function Shell({ user, onLogout, theme, onThemeToggle }) {
  const [requestedPage, setRequestedPage] = useState(pageFromHash),
    [open, setOpen] = useState(false),
    [sidebarCollapsed, setSidebarCollapsed] = useState(
      () => localStorage.getItem("sidebar-collapsed") === "true",
    );
  const [sso, setSso] = useState(null);
  useEffect(() => { api("/auth/sso").then(setSso).catch(() => {}); }, []);
  const availableNav = user.is_admin ? [...nav, ["users", "Usuários", UserCog]] : nav;
  const page = availableNav.some(([id]) => id === requestedPage) ? requestedPage : "dashboard";
  useEffect(() => {
    const sync = () => setRequestedPage(pageFromHash());
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const setPage = (id) => {
    setRequestedPage(id);
    if (hashSlug() !== routes[id]) location.hash = `/${routes[id]}`;
    window.scrollTo(0, 0);
  };
  const toggleSidebar = () => {
    setSidebarCollapsed((collapsed) => {
      const next = !collapsed;
      localStorage.setItem("sidebar-collapsed", String(next));
      return next;
    });
  };
  return (
    <div className={`app${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
      <aside className={open ? "open" : ""}>
        <div className="logo">
          <span>
            <Sprout />
          </span>
          <b className="side-label">Campo Certo</b>
          {/* Aberta: botão à direita do nome. Minimizada: aparece sobre o logo ao passar o mouse. */}
          <button
            className="sidebar-toggle"
            type="button"
            onClick={toggleSidebar}
            title={sidebarCollapsed ? "Expandir barra lateral" : "Minimizar barra lateral"}
            aria-label={sidebarCollapsed ? "Expandir barra lateral" : "Minimizar barra lateral"}
            aria-expanded={!sidebarCollapsed}
          >
            {sidebarCollapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </button>
          <button className="close" onClick={() => setOpen(false)} aria-label="Fechar menu">
            <X />
          </button>
        </div>
        <nav>
          {availableNav.map(([id, label, Icon]) => (
            <button
              key={id}
              className={page === id ? "active" : ""}
              data-tip={label}
              aria-label={label}
              onClick={() => {
                setPage(id);
                setOpen(false);
              }}
            >
              <Icon />
              <span className="side-label">{label}</span>
            </button>
          ))}
        </nav>
        <div className="side-footer">
          <AccountMenu user={user} />
          <button className="logout" type="button" data-tip="Sair" aria-label="Sair" onClick={onLogout}>
            <LogOut />
            <span className="side-label">Sair</span>
          </button>
        </div>
      </aside>
      <GlobalProgress />
      <main className="content">
        <header>
          <button
            className="menu"
            type="button"
            onClick={() => {
              setOpen(true);
            }}
            title="Abrir menu"
            aria-label="Abrir menu"
            aria-expanded={open}
          >
            <Menu />
          </button>
          <div>
            <p className="eyebrow">PAINEL DE GESTÃO</p>
            <h2>{availableNav.find((x) => x[0] === page)?.[1]}</h2>
          </div>
          <CompanySwitcher user={user} api={api} />
          {/* Login único: volta para a aba do SaintSSO, de onde se abre qualquer outro sistema. */}
          {sso?.enabled && (
            <a className="theme-toggle sso-back" href={`${sso.portal}/account`} target="saintsso" title="Voltar ao SaintSSO para abrir outro sistema">
              <LayoutGrid />
              <span>Meus sistemas</span>
            </a>
          )}
          <ThemeToggle theme={theme} onToggle={onThemeToggle} />
          <span className="today">Safra organizada, decisão segura.</span>
        </header>
        <Page id={page} navigate={setPage} user={user} />
      </main>
    </div>
  );
}

export function useData() {
  const [data, setData] = useState({
    producers: [],
    farms: [],
    participants: [],
    loaded: false,
  });
  const reload = () =>
    Promise.all(
      ["producers", "farms", "participants"].map((k) => api("/" + k)),
    ).then(([producers, farms, participants]) =>
      setData({ producers, farms, participants, loaded: true }),
    );
  useEffect(() => {
    reload();
  }, []);
  return [data, reload];
}

export function Page({ id, navigate, user }) {
  const [data, reload] = useData();
  if (id === "dashboard") return <Dashboard navigate={navigate} data={data} />;
  if (id === "producers")
    return (
      <Crud
        loading={!data.loaded}
        type="producers"
        title="Produtores rurais"
        items={data.producers}
        reload={reload}
      />
    );
  if (id === "farms")
    return (
      <Crud
        loading={!data.loaded}
        type="farms"
        title="Fazendas"
        items={data.farms}
        producers={data.producers}
        reload={reload}
      />
    );
  if (id === "participants")
    return (
      <Crud
        loading={!data.loaded}
        type="participants"
        title="Participantes"
        items={data.participants}
        reload={reload}
      />
    );
  if (id === "import") return <Importer data={data} />;
  if (id === "conference") return <Conference data={data} />;
  if (id === "annual-summary") return <AnnualSummary data={data} />;
  if (id === "sped") return <Sped data={data} />;
  if (id === "users" && user.is_admin) return <UserManagement currentUser={user} />;
  return <CattleSummary data={data} />;
}
