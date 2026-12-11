import { useEffect, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { api } from "../api";
import { Empty, Loading } from "../components";

export function CattleSummary({ data }) {
  const [producer, setProducer] = useState("");
  const [farm, setFarm] = useState("");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [years, setYears] = useState([]);
  const [rows, setRows] = useState([]);
  const [reference, setReference] = useState({ acquisitions: 0, sales: 0, informed_notes: 0, cattle_notes: 0 });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const farms = data.farms.filter(item => !producer || String(item.producer_id) === producer);

  useEffect(() => {
    api("/invoice-years").then(values => {
      const current = String(new Date().getFullYear());
      setYears([...new Set([current, ...values])]);
      if (values.length && !values.includes(current)) setYear(values[0]);
    });
  }, []);

  useEffect(() => {
    if (!producer) {
      setRows([]);
      setLoading(false);
      return;
    }
    setLoading(true); setMessage(""); setError("");
    api(`/animal-stock?producer_id=${producer}&farm_id=${farm}&year=${year}`)
      .then(result => { setRows(result.rows); setReference(result.reference); })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, [producer, farm, year]);

  const update = (code, field, value) => setRows(current => current.map(row => row.code === code ? { ...row, [field]: value === "" ? "" : Math.max(0, Math.trunc(Number(value) || 0)) } : row));
  const finalStock = row => Number(row.initial_stock || 0) + Number(row.acquisitions || 0) + Number(row.births || 0) - Number(row.consumption_losses || 0) - Number(row.sales || 0);
  const save = async () => {
    setSaving(true); setMessage(""); setError("");
    try {
      await api('/animal-stock', { method: 'PUT', body: JSON.stringify({ producer_id: Number(producer), farm_id: farm ? Number(farm) : 0, year: Number(year), rows }) });
      setMessage('Movimentação de animais salva com sucesso.');
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  };
  // Quantidades das notas por espécie (classificação da nota na Conferência: bovinos, suínos, ovinos, equinos...).
  const bySpecies = reference.by_species || {};
  const speciesWithNotes = rows.filter(row => bySpecies[row.code]);
  const useNotes = () => setRows(current => current.map(row => bySpecies[row.code] ? { ...row, acquisitions: Number(bySpecies[row.code].acquisitions || 0), sales: Number(bySpecies[row.code].sales || 0), from_notes: true } : row));
  const filledFromNotes = rows.some(row => row.from_notes);
  const totalStock = rows.reduce((total, row) => total + finalStock(row), 0);

  return <>
    <div className="toolbar">
      <div>
        <h1>Estoque e movimentação de animais</h1>
        <p>Registre as informações do rebanho conforme a ficha de movimentação do IRPF.</p>
      </div>
    </div>
    <div className="filters animal-filters">
      <label>
        Ano
        <select value={year} onChange={(event) => setYear(event.target.value)}>
          {years.map(value => <option value={value} key={value}>{value}</option>)}
        </select>
      </label>
      <label>
        Produtor
        <select value={producer} onChange={(event) => { setProducer(event.target.value); setFarm(""); }}>
          <option value="">Selecione um produtor</option>
          {data.producers.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label>
        Fazenda
        <select value={farm} disabled={!producer} onChange={(event) => setFarm(event.target.value)}>
          <option value="">Todas as fazendas</option>
          {farms.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select>
      </label>
    </div>
    {producer ? <section className="animal-stock-card">
      <div className="animal-stock-head">
        <div><p className="eyebrow">MOVIMENTAÇÃO DO REBANHO · BRASIL</p><h2>Estoque total em {year}</h2><small>O estoque final é calculado por: inicial + aquisições + nascimentos − consumo e perdas − vendas.</small></div>
        <div className="animal-stock-total"><small>Estoque final total</small><strong>{loading ? "…" : totalStock.toLocaleString("pt-BR")}</strong></div>
      </div>
      {loading ? <Loading text="Carregando movimentação de animais..." /> : <div className="animal-stock-table-wrap"><table className="animal-stock-table">
        <thead><tr><th>Cód.</th><th>Espécie</th><th>Estoque inicial</th><th>Aquisições</th><th>Nascimentos</th><th>Consumo e perdas</th><th>Vendas</th><th>Estoque final</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.code}>
          <td>{row.code}</td><th scope="row">{row.name}</th>
          {['initial_stock','acquisitions','births','consumption_losses','sales'].map(field => <td key={field}><input type="number" min="0" step="1" inputMode="numeric" value={row[field]} onChange={event => update(row.code, field, event.target.value)} /></td>)}
          <td className={finalStock(row) < 0 ? 'negative' : ''}><b>{finalStock(row).toLocaleString('pt-BR')}</b></td>
        </tr>)}</tbody>
      </table></div>}
      <div className="animal-stock-reference"><div><b>Referência das notas de animais</b>{speciesWithNotes.length
        ? speciesWithNotes.map(row => { const notes = bySpecies[row.code]; return <span key={row.code}>{row.name}: aquisições {Number(notes.acquisitions || 0).toLocaleString('pt-BR')} · vendas {Number(notes.sales || 0).toLocaleString('pt-BR')} · {notes.informed_notes || 0} de {notes.notes || 0} notas com quantidade.</span>; })
        : <span>Nenhuma nota de animais neste ano. Classifique as notas na Conferência (Bovinos, Suínos, Caprinos e ovinos, Equinos ou Outros animais).</span>}</div><div className="animal-stock-reference-actions"><small>{filledFromNotes ? 'Aquisições e vendas preenchidas com as notas. Confira e salve.' : 'Use as notas como apoio ao preenchimento de aquisições e vendas.'}</small><button type="button" className="outline compact" disabled={loading || !speciesWithNotes.length} onClick={useNotes}>Usar quantidades das notas</button></div></div>
      {error && <div className="error">{error}</div>}{message && <div className="success"><CheckCircle2 />{message}</div>}
      <div className="animal-stock-actions"><button className="primary compact" disabled={saving || loading} onClick={save}>{saving ? 'Salvando...' : 'Salvar movimentação'}</button></div>
    </section> : <div className="list-card"><Empty text="Selecione um produtor para preencher o estoque de animais." /></div>}
  </>;
}
