// script.js - Control-Buss (SELEÇÃO EM GRADE + ENTRADA RÁPIDA + ORDENAÇÃO CRONOLÓGICA + LIMITE 10 COM ROLAGEM)
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore, collection, addDoc, updateDoc, deleteDoc, doc, onSnapshot, writeBatch } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// CONFIGURAÇÃO DO FIREBASE
const firebaseConfig = {
  apiKey: "AIzaSyC63Q1eBXVFz5CkLxxWMAfDN6uxWwy_oU8",
  authDomain: "controle-de-campanhas-55ae2.firebaseapp.com",
  projectId: "controle-de-campanhas-55ae2",
  storageBucket: "controle-de-campanhas-55ae2.firebasestorage.app",
  messagingSenderId: "923348616466",
  appId: "1:923348616466:web:8bad212b45af31028ddfcb"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

let cacheOnibus = [];
let cacheCampanhas = [];
let statusCarregamento = { onibus: false, campanhas: false };
let campanhaDetalhesAtual = null;

// Estado da seleção múltipla no modal de campanha (preserva marcados mesmo ao filtrar/buscar)
let prefixosSelecionadosModal = new Set();
let garagemFiltroModal = 'todas';

// Função auxiliar para data local no formato YYYY-MM-DD
function getHojeLocal() {
    return new Date().toLocaleDateString('en-CA');
}

// Converte qualquer formato de timestamp (número ou Firestore Timestamp) em milissegundos
function extrairTimestamp(valor) {
    if (!valor) return 0;
    if (typeof valor === 'number') return valor;
    if (typeof valor === 'object' && typeof valor.toMillis === 'function') return valor.toMillis();
    if (typeof valor === 'object' && typeof valor.seconds === 'number') return valor.seconds * 1000;
    return 0;
}

// Ordenação garantida: última cadastrada sempre no topo, empurrando as anteriores para baixo
function ordenarCampanhasMaisRecentesPrimeiro(lista) {
    return [...lista].sort((a, b) => {
        const timeA = extrairTimestamp(a.criadoEm);
        const timeB = extrairTimestamp(b.criadoEm);

        // 1º critério: timestamp de cadastro (mais recente primeiro)
        if (timeA !== timeB) {
            return timeB - timeA;
        }

        // 2º critério (fallback para registros antigos sem criadoEm): data de início mais recente primeiro
        const inicioA = a.inicio || '';
        const inicioB = b.inicio || '';
        if (inicioA !== inicioB) {
            return inicioB.localeCompare(inicioA);
        }

        // 3º critério: data de vencimento mais recente primeiro
        const fimA = a.fim || '';
        const fimB = b.fim || '';
        if (fimA !== fimB) {
            return fimB.localeCompare(fimA);
        }

        return (b.nome || '').localeCompare(a.nome || '');
    });
}

// DESVINCULAÇÃO AUTOMÁTICA DE CAMPANHAS VENCIDAS (COM WRITEBATCH)
async function verificarCampanhasVencidas() {
    const hoje = getHojeLocal();
    const campanhasVencidas = cacheCampanhas.filter(c => c.fim < hoje);

    if (campanhasVencidas.length === 0) return;

    const batch = writeBatch(db);
    let operacoes = 0;

    for (let o of cacheOnibus) {
        let alterado = false;
        let updates = {};

        if (o.campanha) {
            const campNormal = campanhasVencidas.find(c => c.nome === o.campanha && (c.tipo === 'normal' || !c.tipo));
            if (campNormal) {
                o.campanha = "";
                updates.campanha = "";
                alterado = true;
            }
        }

        if (o.campanha_backseat) {
            const campBackseat = campanhasVencidas.find(c => c.nome === o.campanha_backseat && c.tipo === 'backseat');
            if (campBackseat) {
                o.campanha_backseat = "";
                updates.campanha_backseat = "";
                alterado = true;
            }
        }

        if (alterado) {
            batch.update(doc(db, "onibus", o.id), updates);
            operacoes++;
        }
    }

    if (operacoes > 0) {
        try {
            await batch.commit();
            console.log(`${operacoes} veículo(s) desvinculado(s) de campanhas vencidas.`);
        } catch (error) {
            console.error("Erro ao limpar campanhas vencidas:", error);
        }
    }
}

window.carregarDados = function() {
    // 1. Escuta contínua da coleção "onibus"
    onSnapshot(collection(db, "onibus"), (snapshot) => {
        cacheOnibus = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        cacheOnibus.sort((a, b) => Number(a.prefixo) - Number(b.prefixo));
        
        statusCarregamento.onibus = true;
        processarAtualizacaoTempoReal();
    }, (error) => {
        console.error("Erro no listener de ônibus:", error);
    });

    // 2. Escuta contínua da coleção "campanhas"
    onSnapshot(collection(db, "campanhas"), (snapshot) => {
        const brutas = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        cacheCampanhas = ordenarCampanhasMaisRecentesPrimeiro(brutas);
        
        statusCarregamento.campanhas = true;
        processarAtualizacaoTempoReal();
    }, (error) => {
        console.error("Erro no listener de campanhas:", error);
    });
};

async function processarAtualizacaoTempoReal() {
    if (!statusCarregamento.onibus || !statusCarregamento.campanhas) return;

    await verificarCampanhasVencidas();
    atualizarMetricas();
    renderizarTabelaCampanhas();

    const inputFiltro = document.getElementById("filtro-onibus");
    if (inputFiltro && inputFiltro.value.trim() !== "") {
        window.filtrarOnibus();
    } else {
        renderizarTabelaOnibus(cacheOnibus);
    }
}

function atualizarMetricas() {
    const total = cacheOnibus.length;
    const operando = cacheOnibus.filter(o => o.status === 'Operando').length;
    const parados = cacheOnibus.filter(o => o.status === 'Parado' || o.status === 'Em Manutenção').length;
    
    const hoje = getHojeLocal();

    const campanhasAtivasTradicionais = cacheCampanhas.filter(c => c.fim >= hoje && (c.tipo === 'normal' || !c.tipo));
    const campanhasAtivasBackseat = cacheCampanhas.filter(c => c.fim >= hoje && c.tipo === 'backseat');

    const veiculosOcupadosTradicional = new Set();
    campanhasAtivasTradicionais.forEach(c => {
        if (c.veiculos) c.veiculos.forEach(v => veiculosOcupadosTradicional.add(v));
    });

    const veiculosOcupadosBackseat = new Set();
    campanhasAtivasBackseat.forEach(c => {
        if (c.veiculos) c.veiculos.forEach(v => veiculosOcupadosBackseat.add(v));
    });

    const dispTradicional = total - veiculosOcupadosTradicional.size;
    const dispBackseat = total - veiculosOcupadosBackseat.size;

    if (document.getElementById("metric-total")) document.getElementById("metric-total").innerText = total;
    if (document.getElementById("metric-operando")) document.getElementById("metric-operando").innerText = operando;
    if (document.getElementById("metric-parados")) document.getElementById("metric-parados").innerText = parados;
    if (document.getElementById("metric-livres-tradicional")) document.getElementById("metric-livres-tradicional").innerText = dispTradicional;
    if (document.getElementById("metric-livres-backseat")) document.getElementById("metric-livres-backseat").innerText = dispBackseat;
}

window.renderizarTabelaOnibus = function(lista) {
    const tbody = document.getElementById("tabela-onibus");
    if (!tbody) return;
    
    if (lista.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="py-6 text-center text-gray-500">Nenhum ônibus cadastrado.</td></tr>`;
        return;
    }

    tbody.innerHTML = lista.map(o => {
        let badgeStatus = '';
        if (o.status === 'Operando') badgeStatus = `<span class="px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-800">Operando</span>`;
        else if (o.status === 'Em Manutenção') badgeStatus = `<span class="px-2.5 py-1 text-xs font-semibold rounded-full bg-amber-100 text-amber-800">Em Manutenção</span>`;
        else badgeStatus = `<span class="px-2.5 py-1 text-xs font-semibold rounded-full bg-rose-100 text-rose-800">Parado</span>`;

        const linhaTexto = o.linha && o.linha.trim() !== '' ? o.linha : `<span class="text-gray-400 italic">Não informada</span>`;
        const garagemTexto = o.garagem || `<span class="text-gray-400 italic">Não informada</span>`;
        
        const campanhaTexto = o.campanha && o.campanha.trim() !== '' ? `<span class="px-2 py-0.5 text-xs font-medium rounded bg-indigo-50 text-indigo-700">${o.campanha}</span>` : `<span class="text-gray-400 italic">Sem Campanha</span>`;
        const backseatTexto = o.campanha_backseat && o.campanha_backseat.trim() !== '' ? `<span class="px-2 py-0.5 text-xs font-medium rounded bg-purple-50 text-purple-700">${o.campanha_backseat}</span>` : `<span class="text-gray-400 italic">Sem Backseat</span>`;

        return `
            <tr class="hover:bg-gray-50 transition border-b border-gray-100">
                <td class="py-3 px-6 font-semibold text-gray-900">${o.prefixo}</td>
                <td class="py-3 px-6 text-gray-700">${garagemTexto}</td>
                <td class="py-3 px-6 text-gray-700">${linhaTexto}</td>
                <td class="py-3 px-6">${badgeStatus}</td>
                <td class="py-3 px-6">${campanhaTexto}</td>
                <td class="py-3 px-6">${backseatTexto}</td>
                <td class="py-3 px-6 text-center space-x-2">
                    <button onclick="editarOnibus('${o.id}')" title="Editar" class="text-blue-600 hover:text-blue-800 p-1"><i class="fa-solid fa-pen-to-square"></i></button>
                    <button onclick="deletarOnibus('${o.id}')" title="Excluir" class="text-rose-600 hover:text-rose-800 p-1"><i class="fa-solid fa-trash"></i></button>
                </td>
            </tr>
        `;
    }).join('');
};

window.renderizarTabelaCampanhas = function() {
    const hoje = getHojeLocal();

    const ordenadas = ordenarCampanhasMaisRecentesPrimeiro(cacheCampanhas);
    const normais = ordenadas.filter(c => c.fim >= hoje && (c.tipo === 'normal' || !c.tipo));
    const backseats = ordenadas.filter(c => c.fim >= hoje && c.tipo === 'backseat');
    const vencidas = ordenadas.filter(c => c.fim < hoje);

    const badgeNormal = document.getElementById("contador-campanhas-normal");
    if (badgeNormal) badgeNormal.innerText = `${normais.length} campanha${normais.length === 1 ? '' : 's'}`;

    const badgeBack = document.getElementById("contador-campanhas-backseat");
    if (badgeBack) badgeBack.innerText = `${backseats.length} campanha${backseats.length === 1 ? '' : 's'}`;

    const badgeVenc = document.getElementById("contador-campanhas-vencidas");
    if (badgeVenc) badgeVenc.innerText = `${vencidas.length} vencida${vencidas.length === 1 ? '' : 's'}`;

    gerarLinhasHTML(normais, "tabela-campanhas-normal", "Nenhuma campanha tradicional ativa.");
    gerarLinhasHTML(backseats, "tabela-campanhas-backseat", "Nenhuma campanha backseat ativa.");
    gerarLinhasHTML(vencidas, "tabela-campanhas-vencidas", "Nenhuma campanha no histórico de vencidas.");
};

function gerarLinhasHTML(lista, tbodyId, mensagemVazio) {
    const tbody = document.getElementById(tbodyId);
    if (!tbody) return;
    
    if (lista.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="py-6 text-center text-gray-500">${mensagemVazio}</td></tr>`;
        return;
    }

    const hoje = getHojeLocal();

    tbody.innerHTML = lista.map(c => {
        let statusBadge = '';
        if (hoje < c.inicio) statusBadge = `<span class="px-2.5 py-1 text-xs font-semibold rounded-full bg-blue-100 text-blue-800">Agendada</span>`;
        else if (hoje > c.fim) statusBadge = `<span class="px-2.5 py-1 text-xs font-semibold rounded-full bg-rose-100 text-rose-800">Vencida</span>`;
        else statusBadge = `<span class="px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-800">Ativa</span>`;

        const historico = c.historico_veiculos && c.historico_veiculos.length > 0 ? c.historico_veiculos : (c.veiculos || []);
        const qtdOriginal = historico.length; 
        
        const qtdAtivos = cacheOnibus.filter(o =>
            c.tipo === 'backseat' ? o.campanha_backseat === c.nome : o.campanha === c.nome
        ).length;

        let textoVeiculos = '';
        if (hoje > c.fim) {
            textoVeiculos = `${qtdOriginal} veículos`;
        } else {
            if (qtdAtivos === qtdOriginal || qtdOriginal === 0) {
                textoVeiculos = `${qtdAtivos} veículos`;
            } else {
                textoVeiculos = `<span class="text-blue-700 font-bold">${qtdAtivos} ativos</span> <br><span class="text-xs text-gray-500">(de ${qtdOriginal} cadastrados)</span>`;
            }
        }

        const icone = c.tipo === 'backseat' ? 'fa-chair' : 'fa-bullhorn';
        const corIcone = c.tipo === 'backseat' ? 'text-purple-600' : 'text-indigo-600';

        return `
            <tr class="hover:bg-gray-50 transition border-b border-gray-100">
                <td class="py-3 px-6 font-semibold text-gray-900">
                    <button onclick="abrirDetalhesCampanha('${c.id}')" class="${corIcone} hover:underline text-left font-semibold flex items-center space-x-2">
                        <i class="fa-solid ${icone} text-xs"></i>
                        <span>${c.nome}</span>
                    </button>
                </td>
                <td class="py-3 px-6 text-gray-700 font-medium leading-tight">${textoVeiculos}</td>
                <td class="py-3 px-6 text-gray-700">${formatarData(c.inicio)}</td>
                <td class="py-3 px-6 text-gray-700">${formatarData(c.fim)}</td>
                <td class="py-3 px-6">${statusBadge}</td>
                <td class="py-3 px-6 text-center space-x-2">
                    <button onclick="editarCampanha('${c.id}')" title="Editar Campanha" class="text-blue-600 hover:text-blue-800 p-1"><i class="fa-solid fa-pen-to-square"></i></button>
                    <button onclick="deletarCampanha('${c.id}', '${c.nome}', '${c.tipo || 'normal'}')" title="Excluir Definitivamente" class="text-rose-600 hover:text-rose-800 p-1"><i class="fa-solid fa-trash"></i></button>
                </td>
            </tr>
        `;
    }).join('');
}

window.abrirDetalhesCampanha = function(idCampanha) {
    const campanha = cacheCampanhas.find(c => c.id === idCampanha);
    if (!campanha) return;

    campanhaDetalhesAtual = campanha;

    document.getElementById("modal-detalhes-titulo").innerText = campanha.nome + (campanha.tipo === 'backseat' ? ' (Backseat)' : '');
    document.getElementById("modal-detalhes-inicio").innerText = formatarData(campanha.inicio);
    document.getElementById("modal-detalhes-vencimento").innerText = formatarData(campanha.fim);

    const historico = campanha.historico_veiculos || campanha.veiculos || [];
    let onibusDaCampanha = [];

    if (historico.length > 0) {
        onibusDaCampanha = cacheOnibus.filter(o => historico.includes(o.prefixo));
    } else {
        onibusDaCampanha = cacheOnibus.filter(o => o.campanha === campanha.nome || o.campanha_backseat === campanha.nome);
    }

    const tbody = document.getElementById("tabela-detalhes-onibus");
    const hoje = getHojeLocal();

    if (onibusDaCampanha.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" class="py-4 text-center text-gray-500 italic">Nenhum veículo encontrado no sistema.</td></tr>`;
    } else {
        tbody.innerHTML = onibusDaCampanha.map(o => {
            let badgeStatus = '';
            const campanhaAtual = campanha.tipo === 'backseat' ? o.campanha_backseat : o.campanha;

            if (campanhaAtual && campanhaAtual !== campanha.nome && hoje <= campanha.fim) {
                badgeStatus = `<span class="px-2 py-0.5 text-xs font-semibold rounded-full bg-amber-100 text-amber-800">Movido p/ ${campanhaAtual}</span>`;
            } else {
                if (o.status === 'Operando') badgeStatus = `<span class="px-2 py-0.5 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-800">Operando</span>`;
                else if (o.status === 'Em Manutenção') badgeStatus = `<span class="px-2 py-0.5 text-xs font-semibold rounded-full bg-amber-100 text-amber-800">Manutenção</span>`;
                else badgeStatus = `<span class="px-2 py-0.5 text-xs font-semibold rounded-full bg-rose-100 text-rose-800">Parado</span>`;
            }

            return `
                <tr class="hover:bg-gray-50">
                    <td class="py-2 px-3 font-semibold text-gray-900">${o.prefixo}</td>
                    <td class="py-2 px-3 text-gray-700">${o.garagem || '-'}</td>
                    <td class="py-2 px-3 text-gray-700">${o.linha || '-'}</td>
                    <td class="py-2 px-3">${badgeStatus}</td>
                </tr>
            `;
        }).join('');
    }

    const modal = document.getElementById("modal-detalhes-campanha");
    const rodape = modal.querySelector(".border-t.flex.justify-end");
    if (rodape && !document.getElementById("btn-copiar-detalhes-campanha")) {
        rodape.classList.remove("justify-end");
        rodape.classList.add("justify-between", "items-center", "gap-2", "flex-wrap");

        const btnCopiar = document.createElement("button");
        btnCopiar.id = "btn-copiar-detalhes-campanha";
        btnCopiar.type = "button";
        btnCopiar.onclick = window.copiarListaDetalhesCampanha;
        btnCopiar.className = "px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-medium transition shadow-sm flex items-center space-x-1.5";
        btnCopiar.innerHTML = `<i class="fa-brands fa-whatsapp text-base"></i><span>Copiar Lista p/ Equipe</span>`;

        rodape.insertBefore(btnCopiar, rodape.firstChild);
    }

    const btnCopiarExistente = document.getElementById("btn-copiar-detalhes-campanha");
    if (btnCopiarExistente) {
        btnCopiarExistente.innerHTML = `<i class="fa-brands fa-whatsapp text-base"></i><span>Copiar Lista p/ Equipe</span>`;
        btnCopiarExistente.classList.remove("bg-emerald-800");
        btnCopiarExistente.classList.add("bg-emerald-600");
    }

    modal.classList.remove("hidden");
};

window.copiarListaDetalhesCampanha = function() {
    if (!campanhaDetalhesAtual) return;
    const c = campanhaDetalhesAtual;
    const hoje = getHojeLocal();
    const isVencida = hoje > c.fim;
    const tipoLabel = c.tipo === 'backseat' ? 'Backseat' : 'Tradicional';

    const historico = c.historico_veiculos || c.veiculos || [];
    const onibusDaCampanha = historico.length > 0
        ? cacheOnibus.filter(o => historico.includes(o.prefixo))
        : cacheOnibus.filter(o => o.campanha === c.nome || o.campanha_backseat === c.nome);

    const porGaragem = {};
    onibusDaCampanha.forEach(o => {
        const g = (o.garagem && o.garagem.trim() !== '') ? o.garagem : 'Sem Garagem';
        if (!porGaragem[g]) porGaragem[g] = [];
        porGaragem[g].push(o);
    });

    const linhas = [];
    linhas.push(isVencida
        ? `*REMOÇÃO DE CAMPANHA VENCIDA*`
        : `*LISTA DE VEÍCULOS — CAMPANHA ATIVA*`
    );
    linhas.push(`*Campanha:* ${c.nome} (${tipoLabel})`);
    linhas.push(`*Período:* ${formatarData(c.inicio)} a ${formatarData(c.fim)}`);
    linhas.push(`*Total:* ${onibusDaCampanha.length} veículo(s)`);
    linhas.push(`----------------------------------------`);

    Object.keys(porGaragem).sort().forEach(g => {
        const lista = porGaragem[g].sort((a, b) => Number(a.prefixo) - Number(b.prefixo));
        linhas.push(`\n*${g} (${lista.length}):*`);
        lista.forEach(o => {
            const obsStatus = o.status !== 'Operando' ? ` [${o.status}]` : '';
            linhas.push(`  • ${o.prefixo} — ${o.linha || 'Sem linha'}${obsStatus}`);
        });
    });

    navigator.clipboard.writeText(linhas.join('\n')).then(() => {
        const btn = document.getElementById("btn-copiar-detalhes-campanha");
        if (btn) {
            btn.innerHTML = `<i class="fa-solid fa-check"></i><span>Lista Copiada!</span>`;
            btn.classList.remove("bg-emerald-600");
            btn.classList.add("bg-emerald-800");
            setTimeout(() => {
                btn.innerHTML = `<i class="fa-brands fa-whatsapp text-base"></i><span>Copiar Lista p/ Equipe</span>`;
                btn.classList.remove("bg-emerald-800");
                btn.classList.add("bg-emerald-600");
            }, 2500);
        }
    });
};

window.fecharModalDetalhesCampanha = function() {
    campanhaDetalhesAtual = null;
    document.getElementById("modal-detalhes-campanha").classList.add("hidden");
};

function formatarData(dataStr) {
    if (!dataStr) return '';
    const partes = dataStr.split('-');
    if (partes.length !== 3) return dataStr;
    return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

window.filtrarOnibus = function() {
    const termo = document.getElementById("filtro-onibus").value.toLowerCase();
    const filtrados = cacheOnibus.filter(o => 
        (o.prefixo && o.prefixo.toLowerCase().includes(termo)) ||
        (o.linha && o.linha.toLowerCase().includes(termo)) ||
        (o.garagem && o.garagem.toLowerCase().includes(termo)) ||
        (o.campanha && o.campanha.toLowerCase().includes(termo)) ||
        (o.campanha_backseat && o.campanha_backseat.toLowerCase().includes(termo)) ||
        (o.status && o.status.toLowerCase().includes(termo))
    );
    renderizarTabelaOnibus(filtrados);
};

window.abrirModalOnibus = function(id = null) {
    document.getElementById("form-onibus").reset();
    document.getElementById("onibus-id").value = "";
    if (id) {
        document.getElementById("titulo-modal-onibus").innerText = "Editar Ônibus";
        const obj = cacheOnibus.find(o => o.id === id);
        if (obj) {
            document.getElementById("onibus-id").value = obj.id;
            document.getElementById("onibus-prefixo").value = obj.prefixo || "";
            document.getElementById("onibus-garagem").value = obj.garagem || "";
            document.getElementById("onibus-status").value = obj.status || "Operando";
            document.getElementById("onibus-linha").value = obj.linha || "";
        }
    } else {
        document.getElementById("titulo-modal-onibus").innerText = "Cadastrar Novo Ônibus";
        document.getElementById("onibus-status").value = "Operando";
    }
    document.getElementById("modal-onibus").classList.remove("hidden");
};

window.fecharModalOnibus = function() {
    document.getElementById("modal-onibus").classList.add("hidden");
};

window.salvarOnibus = async function(event) {
    event.preventDefault();
    const id = document.getElementById("onibus-id").value;
    const prefixo = document.getElementById("onibus-prefixo").value.trim();
    const garagem = document.getElementById("onibus-garagem").value;
    const status = document.getElementById("onibus-status").value;
    const linha = document.getElementById("onibus-linha").value.trim();

    const prefixoJaExiste = cacheOnibus.some(o => o.prefixo === prefixo && o.id !== id);
    if (prefixoJaExiste) {
        alert(`Já existe um ônibus cadastrado com o prefixo "${prefixo}".`);
        return;
    }

    const dadosOnibus = { prefixo, garagem, status, linha };

    try {
        if (id) {
            const objAntigo = cacheOnibus.find(o => o.id === id);
            if (objAntigo && objAntigo.campanha) dadosOnibus.campanha = objAntigo.campanha;
            if (objAntigo && objAntigo.campanha_backseat) dadosOnibus.campanha_backseat = objAntigo.campanha_backseat;

            await updateDoc(doc(db, "onibus", id), dadosOnibus);
        } else {
            dadosOnibus.campanha = "";
            dadosOnibus.campanha_backseat = "";
            await addDoc(collection(db, "onibus"), dadosOnibus);
        }
        fecharModalOnibus();
    } catch (error) {
        console.error("Erro ao salvar ônibus:", error);
    }
};

window.editarOnibus = function(id) {
    abrirModalOnibus(id);
};

window.deletarOnibus = async function(id) {
    if (confirm("Deseja realmente excluir este ônibus?")) {
        try {
            await deleteDoc(doc(db, "onibus", id));
        } catch (error) {
            console.error("Erro ao excluir ônibus:", error);
        }
    }
};

// =========================================================================
// SELEÇÃO RÁPIDA EM GRADE MULTI-COLUNAS NO MODAL DE CAMPANHA
// =========================================================================

function resetarControlesSelecaoModal() {
    prefixosSelecionadosModal.clear();
    garagemFiltroModal = 'todas';

    const inputRapido = document.getElementById("entrada-rapida-prefixos");
    const feedbackRapido = document.getElementById("feedback-prefixos-rapidos");
    if (inputRapido) inputRapido.value = "";
    if (feedbackRapido) {
        feedbackRapido.innerText = "";
        feedbackRapido.classList.add("hidden");
    }
}

window.aplicarPrefixosRapidosCampanha = function() {
    const input = document.getElementById("entrada-rapida-prefixos");
    const feedback = document.getElementById("feedback-prefixos-rapidos");
    if (!input || !feedback) return;

    const raw = input.value.trim();
    if (!raw) {
        feedback.className = "text-[11px] text-amber-700 font-medium";
        feedback.innerText = "Digite ou cole pelo menos um prefixo antes de aplicar.";
        feedback.classList.remove("hidden");
        return;
    }

    const tokens = [...new Set(
        raw.split(/[\s,;|\n\r]+/)
           .map(t => t.trim())
           .filter(Boolean)
    )];

    const mapaPrefixos = new Map(
        cacheOnibus.map(o => [String(o.prefixo).trim().toLowerCase(), String(o.prefixo).trim()])
    );

    let marcadosAgora = 0;
    const naoEncontrados = [];

    tokens.forEach(token => {
        const prefixoReal = mapaPrefixos.get(token.toLowerCase());
        if (prefixoReal) {
            if (!prefixosSelecionadosModal.has(prefixoReal)) {
                prefixosSelecionadosModal.add(prefixoReal);
                marcadosAgora++;
            }
        } else {
            naoEncontrados.push(token);
        }
    });

    atualizarChipsSelecionadosModal();
    renderizarGradeOnibusModal();

    const mensagens = [];
    if (tokens.length - naoEncontrados.length > 0) {
        mensagens.push(`${tokens.length - naoEncontrados.length} prefixo(s) localizado(s) (${marcadosAgora} novo(s) marcado(s)).`);
    }
    if (naoEncontrados.length > 0) {
        mensagens.push(`Não encontrados na frota: ${naoEncontrados.join(', ')}.`);
    }

    feedback.innerText = mensagens.join(' ');
    feedback.className = naoEncontrados.length > 0
        ? "text-[11px] text-amber-700 font-medium"
        : "text-[11px] text-emerald-700 font-medium";
    feedback.classList.remove("hidden");

    if (naoEncontrados.length === 0) {
        input.value = "";
    }
};

function obterOnibusFiltradosModal() {
    const tipo = document.getElementById("campanha-tipo").value;
    const campanhaId = document.getElementById("campanha-id").value;
    const campEditando = campanhaId ? cacheCampanhas.find(c => c.id === campanhaId) : null;
    const nomeEditando = campEditando ? campEditando.nome : null;

    const termo = (document.getElementById("busca-onibus-modal")?.value || '').trim().toLowerCase();
    const apenasLivres = document.getElementById("filtro-apenas-livres-modal")?.checked || false;

    return cacheOnibus.filter(o => {
        if (garagemFiltroModal !== 'todas' && (o.garagem || 'Sem Garagem') !== garagemFiltroModal) {
            return false;
        }
        if (apenasLivres) {
            const ocupado = (tipo === 'normal') ? o.campanha : o.campanha_backseat;
            const ehDaPropriaCampanha = nomeEditando && ocupado === nomeEditando;
            if (ocupado && !ehDaPropriaCampanha && !prefixosSelecionadosModal.has(o.prefixo)) {
                return false;
            }
        }
        if (termo) {
            const batePrefixo = (o.prefixo || '').toLowerCase().includes(termo);
            const bateLinha = (o.linha || '').toLowerCase().includes(termo);
            if (!batePrefixo && !bateLinha) return false;
        }
        return true;
    });
}

function renderizarBotoesGaragemModal() {
    const container = document.getElementById("filtros-garagem-modal");
    if (!container) return;

    const garagensExistentes = [...new Set(cacheOnibus.map(o => o.garagem || 'Sem Garagem'))].sort();
    const opcoes = ['todas', ...garagensExistentes];

    container.innerHTML = opcoes.map(g => {
        const ativo = garagemFiltroModal === g;
        const label = g === 'todas' ? `Todas (${cacheOnibus.length})` : `${g} (${cacheOnibus.filter(o => (o.garagem || 'Sem Garagem') === g).length})`;
        const classe = ativo
            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
            : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100';

        return `<button type="button" onclick="filtrarGaragemModal('${g.replace(/'/g, "\\'")}')" class="px-2.5 py-1 rounded-full text-xs font-medium border transition ${classe}">${label}</button>`;
    }).join('');
}

window.filtrarGaragemModal = function(garagem) {
    garagemFiltroModal = garagem;
    renderizarBotoesGaragemModal();
    renderizarGradeOnibusModal();
};

function atualizarChipsSelecionadosModal() {
    const contador = document.getElementById("contador-selecionados-modal");
    const boxChips = document.getElementById("chips-onibus-selecionados");
    if (!contador || !boxChips) return;

    const selecionadosOrdenados = Array.from(prefixosSelecionadosModal).sort((a, b) => Number(a) - Number(b));
    contador.innerText = selecionadosOrdenados.length;

    if (selecionadosOrdenados.length === 0) {
        boxChips.innerHTML = `<span class="text-gray-400 italic">Nenhum veículo selecionado ainda. Toque nos cartões abaixo ou use a entrada rápida.</span>`;
        return;
    }

    boxChips.innerHTML = selecionadosOrdenados.map(pref => `
        <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-600 text-white font-semibold shadow-sm">
            <span>${pref}</span>
            <button type="button" onclick="alternarSelecaoOnibusModal('${pref}')" class="hover:text-indigo-200 leading-none" title="Remover ${pref}">&times;</button>
        </span>
    `).join('');
}

window.alternarSelecaoOnibusModal = function(prefixo) {
    if (prefixosSelecionadosModal.has(prefixo)) {
        prefixosSelecionadosModal.delete(prefixo);
    } else {
        prefixosSelecionadosModal.add(prefixo);
    }
    atualizarChipsSelecionadosModal();
    renderizarGradeOnibusModal();
};

window.selecionarVisiveisCampanha = function(marcar) {
    const visiveis = obterOnibusFiltradosModal();
    visiveis.forEach(o => {
        if (marcar) prefixosSelecionadosModal.add(o.prefixo);
        else prefixosSelecionadosModal.delete(o.prefixo);
    });
    atualizarChipsSelecionadosModal();
    renderizarGradeOnibusModal();
};

window.limparSelecaoCampanha = function() {
    prefixosSelecionadosModal.clear();
    atualizarChipsSelecionadosModal();
    renderizarGradeOnibusModal();
};

window.renderizarGradeOnibusModal = function() {
    const container = document.getElementById("lista-checkbox-onibus");
    if (!container) return;

    const tipo = document.getElementById("campanha-tipo").value;
    const campanhaId = document.getElementById("campanha-id").value;
    const campEditando = campanhaId ? cacheCampanhas.find(c => c.id === campanhaId) : null;
    const nomeEditando = campEditando ? campEditando.nome : null;

    if (cacheOnibus.length === 0) {
        container.innerHTML = `<p class="col-span-full text-xs text-gray-500 italic p-2">Nenhum ônibus cadastrado.</p>`;
        return;
    }

    const filtrados = obterOnibusFiltradosModal();

    if (filtrados.length === 0) {
        container.innerHTML = `<p class="col-span-full text-xs text-gray-500 italic p-4 text-center">Nenhum veículo encontrado com esse filtro.</p>`;
        return;
    }

    container.innerHTML = filtrados.map(o => {
        const selecionado = prefixosSelecionadosModal.has(o.prefixo);
        const ocupado = (tipo === 'normal') ? o.campanha : o.campanha_backseat;

        let statusTag = '';
        if (nomeEditando && ocupado === nomeEditando) {
            statusTag = `<span class="text-[10px] font-semibold text-blue-700 bg-blue-100 px-1.5 py-0.2 rounded truncate max-w-full">Nesta camp.</span>`;
        } else if (ocupado) {
            statusTag = `<span class="text-[10px] font-medium text-amber-800 bg-amber-100 px-1.5 py-0.2 rounded truncate max-w-full" title="${ocupado}">${ocupado}</span>`;
        } else {
            statusTag = `<span class="text-[10px] font-medium text-emerald-700 bg-emerald-100 px-1.5 py-0.2 rounded">Livre</span>`;
        }

        const cardClasse = selecionado
            ? 'bg-indigo-50 border-indigo-600 ring-2 ring-indigo-500 shadow-sm'
            : 'bg-white border-gray-200 hover:border-indigo-300 hover:bg-gray-50';

        const checkIcon = selecionado
            ? `<i class="fa-solid fa-square-check text-indigo-600 text-sm"></i>`
            : `<i class="fa-regular fa-square text-gray-400 text-sm"></i>`;

        return `
        <button type="button" onclick="alternarSelecaoOnibusModal('${o.prefixo}')" class="text-left p-2 rounded-lg border transition flex flex-col justify-between gap-1 ${cardClasse}">
            <div class="flex items-center justify-between w-full">
                <span class="text-sm font-bold text-gray-900">${o.prefixo}</span>
                ${checkIcon}
            </div>
            <span class="text-[11px] text-gray-600 truncate w-full" title="${o.linha || 'Sem linha'}">${o.linha || 'Sem linha'}</span>
            <div class="flex items-center justify-between gap-1 w-full mt-0.5">
                <span class="text-[10px] font-semibold text-gray-500 truncate">${o.garagem || '-'}</span>
                ${statusTag}
            </div>
        </button>
        `;
    }).join('');
};

window.abrirModalCampanha = function(tipo = 'normal') {
    document.getElementById("form-campanha").reset();
    document.getElementById("campanha-id").value = ""; 
    document.getElementById("campanha-tipo").value = tipo;
    
    resetarControlesSelecaoModal();

    const tituloEl = document.getElementById("titulo-modal-campanha");
    tituloEl.innerText = tipo === 'backseat' ? "Cadastrar Nova Campanha Backseat" : "Cadastrar Nova Campanha";

    renderizarBotoesGaragemModal();
    atualizarChipsSelecionadosModal();
    renderizarGradeOnibusModal();

    document.getElementById("modal-campanha").classList.remove("hidden");
};

window.editarCampanha = function(id) {
    const campanha = cacheCampanhas.find(c => c.id === id);
    if (!campanha) return;

    const tipo = campanha.tipo || 'normal';

    document.getElementById("form-campanha").reset();
    document.getElementById("campanha-id").value = campanha.id;
    document.getElementById("campanha-tipo").value = tipo;
    document.getElementById("campanha-nome").value = campanha.nome;
    document.getElementById("campanha-inicio").value = campanha.inicio;
    document.getElementById("campanha-fim").value = campanha.fim;

    document.getElementById("titulo-modal-campanha").innerText = (tipo === 'backseat') ? "Editar Campanha Backseat" : "Editar Campanha";

    resetarControlesSelecaoModal();

    cacheOnibus.forEach(o => {
        const ocupadoAtual = (tipo === 'normal') ? o.campanha : o.campanha_backseat;
        if (ocupadoAtual === campanha.nome) {
            prefixosSelecionadosModal.add(o.prefixo);
        }
    });
    if (prefixosSelecionadosModal.size === 0 && Array.isArray(campanha.veiculos)) {
        campanha.veiculos.forEach(v => prefixosSelecionadosModal.add(v));
    }

    renderizarBotoesGaragemModal();
    atualizarChipsSelecionadosModal();
    renderizarGradeOnibusModal();

    document.getElementById("modal-campanha").classList.remove("hidden");
};

window.fecharModalCampanha = function() {
    document.getElementById("modal-campanha").classList.add("hidden");
};

window.selecionarTodosOnibus = function(marcar) {
    window.selecionarVisiveisCampanha(marcar);
};

// SALVAMENTO ATÔMICO COM WRITEBATCH
window.salvarCampanha = async function(event) {
    event.preventDefault();
    const id = document.getElementById("campanha-id").value; 
    const nome = document.getElementById("campanha-nome").value.trim();
    const inicio = document.getElementById("campanha-inicio").value;
    const fim = document.getElementById("campanha-fim").value;
    const tipo = document.getElementById("campanha-tipo").value; 

    const prefixosSelecionados = Array.from(prefixosSelecionadosModal).sort((a, b) => Number(a) - Number(b));

    if (prefixosSelecionados.length === 0) {
        alert("Selecione pelo menos um ônibus para aplicar a campanha.");
        return;
    }

    try {
        let historico = prefixosSelecionados;
        const batch = writeBatch(db);

        if (id) {
            const campAntiga = cacheCampanhas.find(c => c.id === id);
            if (campAntiga) {
                const historicoAntigo = campAntiga.historico_veiculos || campAntiga.veiculos || [];
                historico = [...new Set([...historicoAntigo, ...prefixosSelecionados])];
            }

            batch.update(doc(db, "campanhas", id), { 
                nome, inicio, fim, tipo, veiculos: prefixosSelecionados, historico_veiculos: historico 
            });
        } else {
            const novaCampRef = doc(collection(db, "campanhas"));
            batch.set(novaCampRef, { 
                nome, inicio, fim, tipo, veiculos: prefixosSelecionados, historico_veiculos: historico, criadoEm: Date.now() 
            });
        }

        // PASSO 1: Limpando o veículo das campanhas anteriores
        for (const prefixo of prefixosSelecionados) {
            const onibusNoBanco = cacheOnibus.find(o => o.prefixo === prefixo);
            if (onibusNoBanco) {
                const campanhaAntiga = tipo === 'normal' ? onibusNoBanco.campanha : onibusNoBanco.campanha_backseat;
                
                if (campanhaAntiga && campanhaAntiga !== nome) {
                    const campanhaParaLimpar = cacheCampanhas.find(c => c.nome === campanhaAntiga && (c.tipo === tipo || (!c.tipo && tipo === 'normal')));
                    
                    if (campanhaParaLimpar) {
                        const novaLista = (campanhaParaLimpar.veiculos || []).filter(v => v !== prefixo);
                        batch.update(doc(db, "campanhas", campanhaParaLimpar.id), { veiculos: novaLista });
                    }
                }
            }
        }

        // PASSO 2: Atualizando os ônibus
        for (let o of cacheOnibus) {
            let updatesOnibus = {};
            let alterouOnibus = false;

            if (tipo === 'normal') {
                if (prefixosSelecionados.includes(o.prefixo)) {
                    if (o.campanha !== nome) {
                        updatesOnibus.campanha = nome;
                        alterouOnibus = true;
                    }
                } else if (o.campanha === nome) { 
                    updatesOnibus.campanha = "";
                    alterouOnibus = true;
                }
            } else if (tipo === 'backseat') {
                 if (prefixosSelecionados.includes(o.prefixo)) {
                    if (o.campanha_backseat !== nome) {
                        updatesOnibus.campanha_backseat = nome;
                        alterouOnibus = true;
                    }
                } else if (o.campanha_backseat === nome) {
                    updatesOnibus.campanha_backseat = "";
                    alterouOnibus = true;
                }
            }

            if (alterouOnibus) {
                batch.update(doc(db, "onibus", o.id), updatesOnibus);
            }
        }

        await batch.commit();
        fecharModalCampanha();
    } catch (error) {
        console.error("Erro ao salvar campanha:", error);
        alert("Erro ao salvar a campanha. Verifique o console.");
    }
};

// EXCLUSÃO ATÔMICA COM WRITEBATCH
window.deletarCampanha = async function(id, nomeCampanha, tipo) {
    if (confirm(`Deseja realmente excluir a campanha "${nomeCampanha}"?`)) {
        try {
            const batch = writeBatch(db);
            batch.delete(doc(db, "campanhas", id));
            
            for (let o of cacheOnibus) {
                let alterado = false;
                let updates = {};

                if (tipo === 'normal' && o.campanha === nomeCampanha) {
                    updates.campanha = "";
                    alterado = true;
                } else if (tipo === 'backseat' && o.campanha_backseat === nomeCampanha) {
                    updates.campanha_backseat = "";
                    alterado = true;
                }

                if (alterado) {
                    batch.update(doc(db, "onibus", o.id), updates);
                }
            }

            await batch.commit();
        } catch (error) {
            console.error("Erro ao excluir campanha:", error);
            alert("Erro ao excluir. Verifique o console.");
        }
    }
};

// --- VISUALIZAÇÃO RÁPIDA DE ÔNIBUS LIVRES ---
window.abrirModalLivres = function(tipo) {
    const hoje = getHojeLocal();
    
    const campanhasAtivas = cacheCampanhas.filter(c => c.fim >= hoje && (tipo === 'normal' ? (c.tipo === 'normal' || !c.tipo) : c.tipo === 'backseat'));
    
    const veiculosOcupados = new Set();
    campanhasAtivas.forEach(c => {
        if (c.veiculos) c.veiculos.forEach(v => veiculosOcupados.add(v));
    });

    const onibusLivres = cacheOnibus.filter(o => !veiculosOcupados.has(o.prefixo) && o.status === 'Operando');

    const garagens = {};
    onibusLivres.forEach(o => {
        const g = (o.garagem && o.garagem.trim() !== '') ? o.garagem : "Outros (Sem Garagem)";
        if (!garagens[g]) garagens[g] = [];
        garagens[g].push(o);
    });

    const titulo = document.getElementById("titulo-modal-livres");
    const conteudo = document.getElementById("conteudo-modal-livres");

    titulo.innerHTML = tipo === 'normal' 
        ? `<i class="fa-solid fa-bullhorn text-indigo-600 mr-2"></i> Livres (Tradicional) — ${onibusLivres.length} veículos` 
        : `<i class="fa-solid fa-chair text-purple-600 mr-2"></i> Livres (Backseat) — ${onibusLivres.length} veículos`;

    if (Object.keys(garagens).length === 0) {
        conteudo.innerHTML = `<div class="bg-white p-6 rounded-xl border border-gray-200 text-center"><p class="text-gray-500 font-medium">Nenhum veículo operando e livre no momento.</p></div>`;
    } else {
        const garagensOrdenadas = Object.keys(garagens).sort();
        let html = '';
        
        garagensOrdenadas.forEach(g => {
            const listaGaragem = garagens[g].sort((a, b) => Number(a.prefixo) - Number(b.prefixo));
            const qtd = listaGaragem.length;
            const corBadge = tipo === 'normal' ? 'bg-indigo-100 text-indigo-800' : 'bg-purple-100 text-purple-800';
            const corPrefixo = tipo === 'normal' ? 'text-indigo-700' : 'text-purple-700';
            
            html += `
            <div class="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
                <div class="bg-gray-50 px-4 py-3 border-b border-gray-200 flex justify-between items-center">
                    <h4 class="font-bold text-gray-800 text-sm uppercase tracking-wider">${g}</h4>
                    <span class="${corBadge} text-xs font-bold px-3 py-1 rounded-full border border-opacity-20 border-current shadow-sm">${qtd} Livre${qtd > 1 ? 's' : ''}</span>
                </div>
                <div class="p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    ${listaGaragem.map(o => `
                        <div class="bg-white border border-gray-200 px-3 py-2 rounded-lg shadow-sm flex items-center justify-between gap-2">
                            <span class="${corPrefixo} text-sm font-bold shrink-0">${o.prefixo}</span>
                            <span class="text-xs text-gray-600 truncate text-right" title="${o.linha || 'Linha não informada'}">${o.linha && o.linha.trim() !== '' ? o.linha : '<em class="text-gray-400">Sem linha</em>'}</span>
                        </div>
                    `).join('')}
                </div>
            </div>
            `;
        });
        conteudo.innerHTML = html;
    }

    document.getElementById("modal-livres").classList.remove("hidden");
};

window.fecharModalLivres = function() {
    document.getElementById("modal-livres").classList.add("hidden");
};

// --- VISUALIZAÇÃO RÁPIDA DE ÔNIBUS PARADOS / MANUTENÇÃO ---
window.abrirModalParados = function() {
    const onibusParados = cacheOnibus.filter(o => o.status === 'Parado' || o.status === 'Em Manutenção');

    const garagens = {};
    onibusParados.forEach(o => {
        const g = (o.garagem && o.garagem.trim() !== '') ? o.garagem : "Outros (Sem Garagem)";
        if (!garagens[g]) garagens[g] = [];
        garagens[g].push(o);
    });

    const conteudo = document.getElementById("conteudo-modal-parados");

    if (Object.keys(garagens).length === 0) {
        conteudo.innerHTML = `<div class="bg-white p-6 rounded-xl border border-gray-200 text-center"><p class="text-gray-500 font-medium">Nenhum veículo parado ou em manutenção no momento.</p></div>`;
    } else {
        const garagensOrdenadas = Object.keys(garagens).sort();
        let html = '';
        
        garagensOrdenadas.forEach(g => {
            const listaGaragem = garagens[g].sort((a, b) => Number(a.prefixo) - Number(b.prefixo));
            const qtd = listaGaragem.length;
            
            html += `
            <div class="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
                <div class="bg-gray-50 px-4 py-3 border-b border-gray-200 flex justify-between items-center">
                    <h4 class="font-bold text-gray-800 text-sm uppercase tracking-wider">${g}</h4>
                    <span class="bg-amber-100 text-amber-800 text-xs font-bold px-3 py-1 rounded-full shadow-sm">${qtd} Veículo${qtd > 1 ? 's' : ''}</span>
                </div>
                <div class="p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    ${listaGaragem.map(o => {
                        const badgeStatus = o.status === 'Em Manutenção'
                            ? `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 shrink-0">Manutenção</span>`
                            : `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 shrink-0">Parado</span>`;
                        return `
                        <div class="bg-white border border-gray-200 px-3 py-2 rounded-lg shadow-sm flex flex-col gap-1">
                            <div class="flex items-center justify-between gap-2">
                                <span class="text-gray-900 text-sm font-bold">${o.prefixo}</span>
                                ${badgeStatus}
                            </div>
                            <span class="text-xs text-gray-600 truncate" title="${o.linha || 'Linha não informada'}">${o.linha && o.linha.trim() !== '' ? o.linha : '<em class="text-gray-400">Sem linha</em>'}</span>
                        </div>
                        `;
                    }).join('')}
                </div>
            </div>
            `;
        });
        conteudo.innerHTML = html;
    }

    document.getElementById("modal-parados").classList.remove("hidden");
};

window.fecharModalParados = function() {
    document.getElementById("modal-parados").classList.add("hidden");
};

// --- GERADOR DE RELATÓRIO COMPLETO OU PERSONALIZADO ---
window.abrirModalRelatorio = function() {
    document.getElementById("feedback-copia").classList.add("hidden");
    gerarPreviewRelatorio();
    document.getElementById("modal-relatorio").classList.remove("hidden");
};

window.fecharModalRelatorio = function() {
    document.getElementById("modal-relatorio").classList.add("hidden");
};

window.gerarPreviewRelatorio = function() {
    const tipo = document.getElementById("relatorio-tipo").value;
    const garagemFiltro = document.getElementById("relatorio-garagem").value;
    const statusFiltro = document.getElementById("relatorio-status").value;
    const hoje = getHojeLocal();
    const dataFormatada = formatarData(hoje);

    let frotaFiltrada = [...cacheOnibus];
    if (garagemFiltro !== 'todas') {
        frotaFiltrada = frotaFiltrada.filter(o => o.garagem === garagemFiltro);
    }
    if (statusFiltro !== 'todos') {
        frotaFiltrada = frotaFiltrada.filter(o => o.status === statusFiltro);
    }

    const ordenadas = ordenarCampanhasMaisRecentesPrimeiro(cacheCampanhas);
    const campanhasAtivasTrad = ordenadas.filter(c => c.fim >= hoje && (c.tipo === 'normal' || !c.tipo));
    const campanhasAtivasBack = ordenadas.filter(c => c.fim >= hoje && c.tipo === 'backseat');

    const ocupadosTrad = new Set();
    campanhasAtivasTrad.forEach(c => (c.veiculos || []).forEach(v => ocupadosTrad.add(v)));

    const ocupadosBack = new Set();
    campanhasAtivasBack.forEach(c => (c.veiculos || []).forEach(v => ocupadosBack.add(v)));

    let linhas = [];
    linhas.push(`*RELATÓRIO CONTROL-BUSS — ${dataFormatada}*`);
    if (garagemFiltro !== 'todas') linhas.push(`Garagem: *${garagemFiltro}*`);
    if (statusFiltro !== 'todos') linhas.push(`Status: *${statusFiltro}*`);
    linhas.push(`========================================`);

    if (tipo === 'completo') {
        const total = frotaFiltrada.length;
        const operando = frotaFiltrada.filter(o => o.status === 'Operando').length;
        const parados = frotaFiltrada.filter(o => o.status !== 'Operando').length;
        const livresTrad = frotaFiltrada.filter(o => !ocupadosTrad.has(o.prefixo) && o.status === 'Operando').length;
        const livresBack = frotaFiltrada.filter(o => !ocupadosBack.has(o.prefixo) && o.status === 'Operando').length;

        linhas.push(`\n*RESUMO GERAL*`);
        linhas.push(`• Frota Total: ${total}`);
        linhas.push(`• Operando: ${operando}`);
        linhas.push(`• Parados / Manutenção: ${parados}`);
        linhas.push(`• Livres (Tradicional): ${livresTrad}`);
        linhas.push(`• Livres (Backseat): ${livresBack}`);

        linhas.push(`\n*CAMPANHAS ATIVAS (${campanhasAtivasTrad.length + campanhasAtivasBack.length})*`);
        [...campanhasAtivasTrad, ...campanhasAtivasBack].forEach(c => {
            const tag = c.tipo === 'backseat' ? '[Backseat]' : '[Tradicional]';
            linhas.push(`• ${c.nome} ${tag} — Venc: ${formatarData(c.fim)} (${(c.veiculos || []).length} veículos)`);
        });

        linhas.push(`\n*DETALHAMENTO DA FROTA (${frotaFiltrada.length})*`);
        frotaFiltrada.forEach(o => {
            const linha = o.linha || 'Sem linha';
            const trad = o.campanha ? `Trad: ${o.campanha}` : 'Trad: Livre';
            const back = o.campanha_backseat ? `Back: ${o.campanha_backseat}` : 'Back: Livre';
            linhas.push(`• ${o.prefixo} (${o.garagem || '-'}) | ${linha} | ${o.status} | ${trad} | ${back}`);
        });
    } 
    else if (tipo === 'livres_tradicional' || tipo === 'livres_backseat') {
        const isTrad = tipo === 'livres_tradicional';
        const setOcupados = isTrad ? ocupadosTrad : ocupadosBack;
        const livres = frotaFiltrada.filter(o => !setOcupados.has(o.prefixo) && (statusFiltro === 'todos' ? o.status === 'Operando' : true));

        linhas.push(`\n*VEÍCULOS LIVRES — ${isTrad ? 'TRADICIONAL' : 'BACKSEAT'} (${livres.length})*`);
        const porGaragem = {};
        livres.forEach(o => {
            const g = o.garagem || 'Sem Garagem';
            if (!porGaragem[g]) porGaragem[g] = [];
            porGaragem[g].push(o);
        });

        Object.keys(porGaragem).sort().forEach(g => {
            linhas.push(`\n*${g} (${porGaragem[g].length}):*`);
            porGaragem[g].forEach(o => {
                linhas.push(`  - ${o.prefixo} (${o.linha || 'Sem linha'})`);
            });
        });
    } 
    else if (tipo === 'parados') {
        const parados = frotaFiltrada.filter(o => o.status === 'Parado' || o.status === 'Em Manutenção');
        linhas.push(`\n*VEÍCULOS PARADOS / MANUTENÇÃO (${parados.length})*`);
        const porGaragem = {};
        parados.forEach(o => {
            const g = o.garagem || 'Sem Garagem';
            if (!porGaragem[g]) porGaragem[g] = [];
            porGaragem[g].push(o);
        });

        Object.keys(porGaragem).sort().forEach(g => {
            linhas.push(`\n*${g} (${porGaragem[g].length}):*`);
            porGaragem[g].forEach(o => {
                linhas.push(`  - ${o.prefixo} [${o.status}] — ${o.linha || 'Sem linha'}`);
            });
        });
    } 
    else if (tipo === 'campanhas') {
        const todasAtivas = [...campanhasAtivasTrad, ...campanhasAtivasBack];
        linhas.push(`\n*CAMPANHAS ATIVAS (${todasAtivas.length})*`);
        todasAtivas.forEach(c => {
            const tag = c.tipo === 'backseat' ? 'Backseat' : 'Tradicional';
            linhas.push(`\n*${c.nome}* (${tag})`);
            linhas.push(`Período: ${formatarData(c.inicio)} até ${formatarData(c.fim)}`);
            const veiculosCamp = cacheOnibus.filter(o => (c.veiculos || []).includes(o.prefixo));
            veiculosCamp.forEach(o => {
                linhas.push(`  - ${o.prefixo} (${o.garagem || '-'}) — ${o.linha || 'Sem linha'}`);
            });
        });
    }

    document.getElementById("conteudo-relatorio").innerText = linhas.join('\n');
};

window.copiarRelatorioTexto = function() {
    const texto = document.getElementById("conteudo-relatorio").innerText;
    navigator.clipboard.writeText(texto).then(() => {
        const fb = document.getElementById("feedback-copia");
        fb.classList.remove("hidden");
        setTimeout(() => fb.classList.add("hidden"), 3000);
    });
};

window.imprimirRelatorio = function() {
    const texto = document.getElementById("conteudo-relatorio").innerText;
    const janela = window.open('', '_blank');
    janela.document.write(`
        <html>
        <head><title>Relatório Control-Buss</title></head>
        <body style="font-family: monospace; white-space: pre-wrap; padding: 24px; line-height: 1.5; font-size: 13px;">${texto}</body>
        </html>
    `);
    janela.document.close();
    janela.print();
};

window.onload = carregarDados;
