export function companyHeaders() {
  const selected = sessionStorage.getItem("active-company");
  try {
    return selected && JSON.parse(localStorage.getItem("user"))?.is_admin ? { "X-Company-Id": selected } : {};
  } catch { return {}; }
}

// Conta as requisições em andamento para a barra de carregamento do topo da tela.
let pending = 0;
const loadingListeners = new Set();
export const onLoadingChange = (listener) => { loadingListeners.add(listener); return () => loadingListeners.delete(listener); };
const track = (promise) => {
  pending++;
  loadingListeners.forEach((listener) => listener(pending > 0));
  return promise.finally(() => { pending--; loadingListeners.forEach((listener) => listener(pending > 0)); });
};

export function api(path, options = {}) {
  return track(request(path, options));
}

function request(path, options) {
  const token = localStorage.getItem("token");
  const headers = {
    ...(options.body instanceof FormData
      ? {}
      : { "Content-Type": "application/json" }),
    ...companyHeaders(),
    ...options.headers,
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`/api${path}`, { ...options, headers })
    .then(async (r) => {
      const body = r.status === 204 ? "" : await r.text();
      let data = null;
      if (body) {
        try { data = JSON.parse(body); }
        catch {
          // Corpo não-JSON costuma ser uma página de erro da Cloudflare (o site roda atrás de um túnel).
          const message =
            r.status === 524 || r.status === 504
              ? "O servidor demorou demais para responder. Tente novamente em alguns minutos."
              : r.status >= 500
                ? `O servidor está fora do ar ou reiniciando (erro ${r.status}). Tente novamente em instantes.`
                : `O servidor retornou uma resposta inválida (erro ${r.status}).`;
          data = { error: message };
        }
      }
      if (r.status === 401 && token) {
        localStorage.removeItem("token");
        localStorage.removeItem("user");
        sessionStorage.removeItem("active-company");
        location.reload();
      }
      if (!r.ok) throw new Error(data?.error || `Não foi possível concluir a operação (erro ${r.status}).`);
      return data;
    })
    .catch((error) => {
      if (error instanceof TypeError) throw new Error("Não foi possível conectar ao servidor. Verifique se o backend está em execução.");
      throw error;
    });
}

export async function invoiceXml(row) {
  const response = await track(fetch(`/api/invoices/${row.id}/xml`, {
    headers: { Authorization: `Bearer ${localStorage.getItem("token")}`, ...companyHeaders() },
  }));
  if (!response.ok) throw new Error("Não foi possível obter o XML desta nota.");
  return response;
}

// Baixa um arquivo protegido pela sessão (anexos, relatórios) e o entrega ao navegador.
export async function downloadFile(path, filename) {
  const response = await track(fetch(`/api${path}`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}`, ...companyHeaders() } }));
  if (!response.ok) throw new Error("Não foi possível baixar o arquivo.");
  const url = URL.createObjectURL(await track(response.blob()));
  const link = document.createElement("a");
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
