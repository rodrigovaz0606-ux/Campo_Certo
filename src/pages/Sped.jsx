import { useEffect, useState } from "react";
import { CheckCircle2, Download, Save } from "lucide-react";
import { api, companyHeaders } from "../api";
import { money, maskIe } from "../format";
import { Empty, Loading, Spinner } from "../components";

const lastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const monthLabel = (month) => month ? new Date(`${month}-15T12:00:00`).toLocaleDateString("pt-BR", { month: "long", year: "numeric" }) : "";
const previousMonth = (month) => { const [y, m] = month.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; };
const decimal = (value) => Number(String(value ?? "").replace(/\./g, "").replace(",", ".")) || 0;
const brl = (value) => (Number(value) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// EFD ICMS/IPI (SPED Fiscal) mensal, no modelo do programa usado pelo escritório: uma escrituração por inscrição estadual.
export function Sped({ data }) {
  const [producer, setProducer] = useState("");
  const [farm, setFarm] = useState("");
  const [month, setMonth] = useState(lastMonth);
  const [form, setForm] = useState(null);
  const [info, setInfo] = useState(null);
  const [balance, setBalance] = useState("0,00");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const farms = data.farms.filter((item) => String(item.producer_id) === producer);
  const selectedFarm = farms.find((item) => String(item.id) === farm);

  useEffect(() => { if (farms.length === 1) setFarm(String(farms[0].id)); }, [producer]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setResult(null); setError("");
    if (!farm || !month) { setForm(null); setInfo(null); return; }
    setLoading(true);
    api(`/sped/settings?farm_id=${farm}&month=${month}`)
      .then((data) => {
        setForm({ settings: data.settings, accountant: data.accountant });
        setInfo(data);
        setBalance(brl(data.previous?.carry || 0));
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [farm, month]);

  const set = (group, key, value) => setForm((current) => ({ ...current, [group]: { ...current[group], [key]: value } }));
  const input = (label, group, key, { wide, ...props } = {}) => <label className={wide ? "lcdpr-wide" : undefined}>{label}<input value={form[group][key] ?? ""} onChange={(e) => set(group, key, e.target.value)} {...props} /></label>;
  const save = () => api("/sped/settings", { method: "PUT", body: JSON.stringify({ farm_id: Number(farm), ...form }) });
  const saveOnly = async () => {
    setBusy(true); setError("");
    try { await save(); setResult({ saved: true, errors: [], warnings: [] }); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const generate = async (event) => {
    event.preventDefault();
    setBusy(true); setError(""); setResult(null);
    try {
      await save();
      const query = new URLSearchParams({ farm_id: farm, month, previous_balance: String(decimal(balance)) });
      const response = await fetch(`/api/sped?${query}`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}`, ...companyHeaders() } });
      const data = await response.json();
      if (!response.ok && response.status !== 422) throw new Error(data.error || "Não foi possível gerar o arquivo.");
      setResult(data);
      if (!data.errors?.length) {
        // O arquivo sai só com caracteres simples (sem acento); grava em Latin-1, como o PVA espera.
        const bytes = Uint8Array.from(data.text, (char) => char.charCodeAt(0) & 0xff);
        const url = URL.createObjectURL(new Blob([bytes], { type: "text/plain;charset=iso-8859-1" }));
        const link = document.createElement("a");
        link.href = url; link.download = data.filename; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  return <>
    <div className="toolbar">
      <div>
        <p className="eyebrow">ESCRITURAÇÃO FISCAL DIGITAL · EFD ICMS/IPI</p>
        <h1>SPED ICMS mensal</h1>
        <p>Gera o arquivo do mês para cada inscrição estadual do produtor, a partir das notas importadas.</p>
      </div>
    </div>
    <div className="filters">
      <label>Produtor
        <select value={producer} onChange={(e) => { setProducer(e.target.value); setFarm(""); }}>
          <option value="">Selecione um produtor</option>
          {data.producers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label>Fazenda (inscrição estadual)
        <select value={farm} disabled={!producer} onChange={(e) => setFarm(e.target.value)}>
          <option value="">{producer && !farms.length ? "Produtor sem fazendas cadastradas" : "Selecione a fazenda"}</option>
          {farms.map((item) => <option value={item.id} key={item.id}>{item.name} · IE {maskIe(item.state_registration)}</option>)}
        </select>
      </label>
      <label>Mês
        <input type="month" value={month} max={new Date().toISOString().slice(0, 7)} onChange={(e) => setMonth(e.target.value)} />
      </label>
    </div>
    {!farm ? <div className="list-card"><Empty text="Selecione o produtor e a fazenda (inscrição estadual) para gerar o SPED do mês." /></div>
      : loading || !form ? (error ? <div className="error">{error}</div> : <div className="list-card"><Loading text="Carregando os dados do SPED..." /></div>)
      : <form className="list-card sped-card modal-form lcdpr-form" onSubmit={generate}>
        <p className="lcdpr-note">
          <b>{info.invoices}</b> nota(s) com XML desta inscrição em {monthLabel(month)} · leiaute {info.version}
          {info.withoutFarm > 0 && <> · <span className="sped-alert">{info.withoutFarm} nota(s) do produtor sem fazenda neste mês (vincule na Conferência)</span></>}
        </p>
        <fieldset><legend>Apuração do ICMS</legend>
          <label>Saldo credor do mês anterior (R$)
            <input inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} onBlur={() => setBalance(brl(decimal(balance)))} />
            <small className="lcdpr-farm-help">{info.previous ? `Veio do SPED de ${monthLabel(previousMonth(month))} gerado aqui. Confira com o arquivo entregue.` : "Nenhum SPED do mês anterior gerado aqui: informe o saldo credor do último arquivo entregue."}</small>
          </label>
          <label>Finalidade<select value={form.settings.finalidade} onChange={(e) => set("settings", "finalidade", e.target.value)}><option value="0">0 - Remessa do arquivo original</option><option value="1">1 - Remessa do arquivo substituto</option></select></label>
          {input("CFOP das compras dentro do estado", "settings", "cfop_entrada_estado", { inputMode: "numeric", maxLength: 4 })}
          {input("CFOP das compras de fora do estado", "settings", "cfop_entrada_fora", { inputMode: "numeric", maxLength: 4 })}
        </fieldset>
        <details className="lcdpr-details" open={!form.accountant.crc || !form.accountant.cod_mun}>
          <summary>Dados do estabelecimento e do contador {!form.accountant.crc || !form.accountant.cod_mun ? "(preencha uma vez)" : "(salvos)"}</summary>
          <fieldset><legend>Estabelecimento (registro 0005)</legend>
            {input("Nome fantasia", "settings", "fantasia", { wide: true, maxLength: 60 })}
            {input("Telefone", "settings", "telefone")}
            {input("E-mail", "settings", "email", { type: "email" })}
            <label>Perfil<select value={form.settings.perfil} onChange={(e) => set("settings", "perfil", e.target.value)}><option value="A">A</option><option value="B">B</option><option value="C">C</option></select></label>
            <label>Atividade<select value={form.settings.atividade} onChange={(e) => set("settings", "atividade", e.target.value)}><option value="1">1 - Outros</option><option value="0">0 - Industrial ou equiparado</option></select></label>
            <p className="lcdpr-farm-help">Endereço, CEP e município vêm do cadastro da fazenda{selectedFarm?.city_code ? "" : " (falta o município: preencha em Fazendas)"}.</p>
          </fieldset>
          <fieldset><legend>Contador (registro 0100) · vale para todos os produtores</legend>
            {input("Nome ou razão social", "accountant", "nome", { wide: true })}
            {input("CPF do contador", "accountant", "cpf", { inputMode: "numeric" })}
            {input("CRC", "accountant", "crc")}
            {input("CNPJ do escritório", "accountant", "cnpj", { inputMode: "numeric" })}
            {input("CEP", "accountant", "cep", { inputMode: "numeric" })}
            {input("Endereço", "accountant", "endereco", { wide: true })}
            {input("Número", "accountant", "numero")}
            {input("Complemento", "accountant", "complemento")}
            {input("Bairro", "accountant", "bairro")}
            {input("Município (código IBGE)", "accountant", "cod_mun", { inputMode: "numeric", maxLength: 7 })}
            {input("Telefone", "accountant", "telefone")}
            {input("E-mail", "accountant", "email", { type: "email" })}
          </fieldset>
        </details>
        {error && <div className="error">{error}</div>}
        {result?.errors?.length > 0 && <div className="error-list"><b>Corrija antes de gerar:</b>{result.errors.map((item) => <span key={item}>{item}</span>)}</div>}
        {result && !result.errors?.length && !result.saved && <div className="success lcdpr-success"><CheckCircle2 /><span>
          Arquivo <b>{result.filename}</b> gerado ({result.summary.lines} linhas): {result.summary.entries} entrada(s), {result.summary.outputs} saída(s), {result.summary.participants} participante(s) e {result.summary.items} item(ns).
          {" "}ICMS: créditos {money.format(result.summary.credits)}, débitos {money.format(result.summary.debits)}, saldo anterior {money.format(result.summary.previousBalance)} → <b>saldo credor a transportar {money.format(result.summary.carry)}</b>. Valide no PVA da Receita antes de transmitir.
        </span></div>}
        {result?.saved && <div className="success"><CheckCircle2 />Dados salvos.</div>}
        {result?.warnings?.length > 0 && <div className="lcdpr-warnings"><b>Confira:</b>{result.warnings.map((item) => <span key={item}>{item}</span>)}</div>}
        <div className="actions">
          <button type="button" onClick={saveOnly} disabled={busy}><Save />Salvar dados</button>
          <button className="primary" disabled={busy}>{busy ? <Spinner /> : <Download />}{busy ? "Gerando..." : "Gerar SPED do mês"}</button>
        </div>
      </form>}
  </>;
}
