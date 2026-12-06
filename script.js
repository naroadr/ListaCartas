'use strict';


(function () {
    try {
        var t = localStorage.getItem('cardlist_tema');
        if (!t) t = matchMedia('(prefers-color-scheme: light)').matches ? 'claro' : 'oscuro';
        document.documentElement.dataset.tema = t;
    } catch (e) {}
})();

const CLAVE = 'cardlist_v2';
const CLAVE_TEMA = 'cardlist_tema';
const CLAVES_ANTIGUAS = { lista: 'misCartasPokemon', binder: 'misCartasBinder' };
const DISTRIBUCIONES = { 4: 2, 9: 3, 12: 4 };
const NUEVO_SET = '__nuevo__';

const $ = (sel, raiz = document) => raiz.querySelector(sel);
const $$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const reducirMovimiento = matchMedia('(prefers-reduced-motion: reduce)');
const unaPagina = matchMedia('(max-width: 720px)');

const ICONO = {
    chevron: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>'
};

function estadoVacio() {
    return { version: 2, cartas: [], binder: {}, config: { huecos: 9, paginas: 20, pagina: 1, modoEdicion: true, ultimaCopia: null } };
}

function urlSegura(u) {
    u = String(u ?? '').trim();
    return /^(https?:\/\/|data:image\/)/i.test(u) ? u : '';
}

function normalizar(datos) {
    let crudas, binderCrudo = {}, cfg = {};
    if (Array.isArray(datos)) crudas = datos;
    else if (datos && Array.isArray(datos.cartas)) { crudas = datos.cartas; binderCrudo = datos.binder; cfg = datos.config; }
    else if (datos && Array.isArray(datos.wishlist)) { crudas = datos.wishlist; binderCrudo = datos.binder; }
    else return null;
    if (!binderCrudo || typeof binderCrudo !== 'object') binderCrudo = {};
    if (!cfg || typeof cfg !== 'object') cfg = {};

    const cartas = [];
    const ids = new Set();
    const limpiar = c => {
        if (!c || typeof c !== 'object') return null;
        const nombre = String(c.nombre ?? '').trim();
        const set = String(c.set ?? '').trim();
        const numero = Number(c.numero);
        if (!nombre || !set || !Number.isFinite(numero)) return null;
        let id = typeof c.id === 'string' && c.id && !ids.has(c.id) ? c.id : uid();
        ids.add(id);
        return { id, nombre, imagen: urlSegura(c.imagen), set, numero, nota: String(c.nota ?? '').trim(), obtenida: !!c.obtenida };
    };
    crudas.forEach(c => { const l = limpiar(c); if (l) cartas.push(l); });

    const binder = {};
    const usados = new Set();
    for (const [clave, valor] of Object.entries(binderCrudo)) {
        if (!/^\d+_\d+$/.test(clave)) continue;
        let id = null;
        if (typeof valor === 'string' && cartas.some(c => c.id === valor)) id = valor;
        else if (valor && typeof valor === 'object') {
            const numero = Number(valor.numero);
            const candidatas = cartas.filter(c => c.set === valor.set && c.numero === numero);
            const exacta = candidatas.find(c => c.nombre === valor.nombre && !usados.has(c.id)) || candidatas.find(c => !usados.has(c.id));
            if (exacta) id = exacta.id;
            else {
                const nueva = limpiar(valor);
                if (nueva) { cartas.push(nueva); id = nueva.id; }
            }
        }
        if (id && !usados.has(id)) { binder[clave] = id; usados.add(id); }
    }

    const maxPagUsada = Object.keys(binder).reduce((m, k) => Math.max(m, parseInt(k, 10)), 0);
    let paginas = Math.max(2, Number(cfg.paginas) || 20, maxPagUsada);
    if (paginas % 2) paginas++;
    return {
        version: 2, cartas, binder,
        config: {
            huecos: DISTRIBUCIONES[cfg.huecos] ? Number(cfg.huecos) : 9,
            paginas,
            pagina: Math.max(1, Number(cfg.pagina) || 1),
            modoEdicion: cfg.modoEdicion !== false,
            ultimaCopia: Number(cfg.ultimaCopia) || null
        }
    };
}

let seMigro = false;
function cargar() {
    try {
        const crudo = localStorage.getItem(CLAVE);
        if (crudo) { const e = normalizar(JSON.parse(crudo)); if (e) return e; }
    } catch (_) {  }
    try {
        const lista = JSON.parse(localStorage.getItem(CLAVES_ANTIGUAS.lista) || 'null');
        const binder = JSON.parse(localStorage.getItem(CLAVES_ANTIGUAS.binder) || 'null');
        if (Array.isArray(lista) && lista.length) {
            const e = normalizar({ wishlist: lista, binder: binder || {} });
            if (e) { seMigro = true; return e; }
        }
    } catch (_) {}
    return estadoVacio();
}

let estado = cargar();

function guardar() {
    try { localStorage.setItem(CLAVE, JSON.stringify(estado)); }
    catch (_) { avisar('No se pudo guardar en este navegador. Exporta tu lista para no perderla.', 'error'); }
}

function mutar(fn) { fn(); guardar(); render(); }

function conDeshacer(mensaje, fn, ms) {
    const foto = JSON.stringify(estado);
    fn(); guardar(); render();
    avisar(mensaje, 'info', { texto: 'Deshacer', fn: () => { estado = JSON.parse(foto); guardar(); render(); } }, ms);
}

const filtros = { texto: '', set: '', estado: 'pendientes', orden: 'set' };
const colapsados = new Set();
let editandoId = null;
let seleccion = null;
let pagina = estado.config.pagina;
let zoomLista = [];
let zoomPos = 0;
let huecoObjetivo = null;
let arrastre = null;

let porId = new Map();
let huecoDeCarta = new Map();

const el = {
    resumen: $('#resumen'), coleccion: $('#coleccion'), contador: $('#contador-resultados'),
    form: $('#formulario-carta'), nombre: $('#form-nombre'), imagen: $('#form-imagen'),
    set: $('#form-set-select'), setNuevo: $('#form-set-nuevo'), campoSetNuevo: $('#campo-set-nuevo'),
    numero: $('#form-numero'), nota: $('#form-nota'), submit: $('#btn-submit'), cancelar: $('#btn-cancelar-edicion'),
    previa: $('#vista-previa'), previaImg: $('#vista-previa-img'), masivo: $('#form-masivo'),
    fTexto: $('#filtro-texto'), fSet: $('#filtro-set'), fOrden: $('#filtro-orden'),
    seccionBinder: $('#seccion-binder'), libro: $('#libro'), infoPag: $('#info-pagina'),
    btnAnt: $('#btn-pagina-anterior'), btnSig: $('#btn-pagina-siguiente'), irPag: $('#ir-pagina'),
    selHuecos: $('#sel-huecos'), binderCont: $('#binder-cont'),
    barraSel: $('#barra-seleccion'), textoSel: $('#texto-seleccion'),
    dlgZoom: $('#dlg-zoom'), zoomVisual: $('#zoom-visual'), zoomPie: $('#zoom-pie'), zoomAnt: $('#zoom-ant'), zoomSig: $('#zoom-sig'),
    dlgSel: $('#dlg-selector'), selBuscar: $('#selector-buscar'), selLista: $('#selector-lista'), selTitulo: $('#selector-titulo'),
    avisos: $('#avisos'), archivo: $('#archivo-importar')
};

function avisar(mensaje, tipo = 'info', accion = null, ms = null) {
    const t = document.createElement('div');
    t.className = 'toast ' + tipo;
    t.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
    const txt = document.createElement('span');
    txt.textContent = mensaje;
    t.append(txt);
    let cerrado = false;
    const cerrar = () => { if (!cerrado) { cerrado = true; t.remove(); } };
    if (accion) {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = accion.texto;
        b.addEventListener('click', () => { accion.fn(); cerrar(); });
        t.append(b);
    }
    el.avisos.append(t);
    while (el.avisos.children.length > 3) el.avisos.firstElementChild.remove();
    setTimeout(cerrar, ms || (accion ? 9000 : 4500));
}

function alternarTema() {
    const nuevo = document.documentElement.dataset.tema === 'claro' ? 'oscuro' : 'claro';
    document.documentElement.dataset.tema = nuevo;
    try { localStorage.setItem(CLAVE_TEMA, nuevo); } catch (_) {}
}

function htmlVisual(c) {
    return `<span class="ph"><b>${esc(c.nombre)}</b><i>Nº ${esc(c.numero)}</i></span>` +
        (c.imagen ? `<img class="img-carta" src="${esc(c.imagen)}" alt="" loading="lazy" draggable="false">` : '');
}

// ==========================================
// BUSCADOR DE CARTAS (API pokemontcg.io)
// ==========================================
const inputApi = $('#buscador-api');
const cajaApi = $('#resultados-api');
let resultadosApi = [];
let timerApi;
let busquedaApiN = 0;

inputApi.addEventListener('input', () => {
    clearTimeout(timerApi);
    const texto = inputApi.value.trim();
    if (texto.length < 3) { cajaApi.innerHTML = ''; return; }
    // Espera 400ms tras dejar de escribir para no saturar la API
    timerApi = setTimeout(() => buscarCartasApi(texto), 400);
});

async function buscarCartasApi(texto) {
    const n = ++busquedaApiN;
    cajaApi.innerHTML = '<p class="api-mensaje">Buscando…</p>';
    try {
        const q = encodeURIComponent(`name:"${texto.replace(/"/g, '')}*"`);
        const url = `https://api.pokemontcg.io/v2/cards?q=${q}&pageSize=24&orderBy=-set.releaseDate&select=id,name,number,set,images`;
        const resp = await fetch(url);
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const json = await resp.json();
        if (n !== busquedaApiN) return; // llegó una búsqueda más nueva
        resultadosApi = json.data || [];
        pintarResultadosApi();
    } catch (_) {
        if (n !== busquedaApiN) return;
        cajaApi.innerHTML = '<p class="api-mensaje">No se pudo conectar con la API. Inténtalo de nuevo o añade la carta a mano.</p>';
    }
}

function datosDesdeApi(c) {
    const crudo = String(c.number);
    const soloDigitos = /^\d+$/.test(crudo);
    return {
        nombre: c.name,
        set: c.set.name,
        numero: parseInt(crudo.replace(/\D/g, ''), 10) || 0,
        imagen: urlSegura(c.images?.large || c.images?.small),
        // Si el número es tipo "TG05", se guarda entero en la nota para no confundirla con otra
        nota: soloDigitos ? '' : crudo
    };
}

function pintarResultadosApi() {
    if (!resultadosApi.length) { cajaApi.innerHTML = '<p class="api-mensaje">Sin resultados.</p>'; return; }
    cajaApi.innerHTML = resultadosApi.map((c, i) => {
        const ya = existeDuplicado(datosDesdeApi(c), null);
        return `
        <div class="resultado-api">
            <img src="${esc(c.images?.small)}" alt="${esc(c.name)}" loading="lazy">
            <strong>${esc(c.name)}</strong>
            <span>${esc(c.set.name)} · Nº ${esc(c.number)}</span>
            <button type="button" data-api-i="${i}" ${ya ? 'disabled' : ''}>${ya ? '✔ En tu lista' : '➕ Añadir'}</button>
        </div>`;
    }).join('');
}

cajaApi.addEventListener('click', e => {
    const boton = e.target.closest('button[data-api-i]');
    if (!boton) return;
    const c = resultadosApi[Number(boton.dataset.apiI)];
    if (!c) return;
    const datos = datosDesdeApi(c);
    if (existeDuplicado(datos, null)) { boton.disabled = true; boton.textContent = '✔ En tu lista'; return; }
    mutar(() => estado.cartas.push({ id: uid(), ...datos, obtenida: false }));
    boton.disabled = true;
    boton.textContent = '✔ Añadida';
    avisar(`Añadida: ${datos.nombre}`, 'ok');
});

function paginaDe(clave) { return parseInt(clave, 10); }

function htmlCarta(c) {
    const nota = c.nota ? ` · ${esc(c.nota)}` : '';
    return `
    <article class="carta ${c.obtenida ? 'carta-obtenida' : ''}" data-id="${esc(c.id)}">
        <div class="visual carta-visual" data-accion="zoom" role="button" tabindex="0"
             aria-label="Ampliar ${esc(c.nombre)}, número ${esc(c.numero)}" ${estado.config.modoEdicion ? 'draggable="true"' : ''}>
            ${htmlVisual(c)}
        </div>
        <div class="carta-info">
            <strong title="${esc(c.nombre)}">${esc(c.nombre)}</strong>
            <div class="meta">Nº ${esc(c.numero)}${nota}</div>
            <label class="check">
                <input type="checkbox" data-accion="toggle" ${c.obtenida ? 'checked' : ''}>
                <span>¿La tengo?</span>
            </label>
            <div class="carta-acciones">
                <button type="button" class="btn-editar" data-accion="editar" aria-label="Editar ${esc(c.nombre)}">Editar</button>
                <button type="button" class="btn-eliminar" data-accion="borrar" aria-label="Borrar ${esc(c.nombre)}">Borrar</button>
            </div>
        </div>
    </article>`;
}

function indexar() {
    porId = new Map(estado.cartas.map(c => [c.id, c]));
    huecoDeCarta = new Map();
    for (const [clave, id] of Object.entries(estado.binder)) {
        if (porId.has(id)) huecoDeCarta.set(id, clave);
        else delete estado.binder[clave];
    }
    if (seleccion && !porId.has(seleccion)) seleccion = null;
    if (editandoId && !porId.has(editandoId)) finalizarEdicion();
}

function render() {
    indexar();
    renderResumen();
    renderSets();
    renderFiltros();
    renderColeccion();
    renderBinder();
    renderBarraSeleccion();
}

function renderResumen() {
    const total = estado.cartas.length;
    const obt = estado.cartas.filter(c => c.obtenida).length;
    const pct = total ? Math.round(obt / total * 100) : 0;
    const sets = new Set(estado.cartas.map(c => c.set)).size;
    let avisoCopia = '';
    if (total) {
        const u = estado.config.ultimaCopia;
        const dias = u ? Math.floor((Date.now() - u) / 864e5) : null;
        if (dias === null) avisoCopia = 'Aún no has guardado ninguna copia de seguridad. ';
        else if (dias >= 30) avisoCopia = `Tu última copia de seguridad es de hace ${dias} días. `;
        if (avisoCopia) avisoCopia = `<p class="aviso-copia">${avisoCopia}<button type="button" class="enlace" data-accion="exportar">Guardar copia ahora</button></p>`;
    }
    el.resumen.innerHTML = `
        <div class="stats">
            <div><span class="stat-num">${obt}<small>/${total}</small></span><span class="stat-txt">obtenidas (${pct}%)</span></div>
            <div><span class="stat-num">${total - obt}</span><span class="stat-txt">pendientes</span></div>
            <div><span class="stat-num">${huecoDeCarta.size}</span><span class="stat-txt">en el binder</span></div>
            <div><span class="stat-num">${sets}</span><span class="stat-txt">sets</span></div>
        </div>
        <div class="barra" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Progreso total"><i style="width:${pct}%"></i></div>
        ${avisoCopia}`;
}

function listaSets() {
    return [...new Set(estado.cartas.map(c => c.set))].sort((a, b) => a.localeCompare(b));
}

function renderSets() {
    const sets = listaSets();
    const actual = el.set.value;
    el.set.innerHTML = `<option value="" disabled>-- Selecciona un set --</option>` +
        sets.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('') +
        `<option value="${NUEVO_SET}">➕ Añadir nuevo set</option>`;
    el.set.value = (sets.includes(actual) || actual === NUEVO_SET) ? actual : '';
    if (filtros.set && !sets.includes(filtros.set)) filtros.set = '';
    el.fSet.innerHTML = `<option value="">Todos los sets</option>` + sets.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
    el.fSet.value = filtros.set;
    alternarCampoSetNuevo();
}

function renderFiltros() {
    $$('[data-accion="estado"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.valor === filtros.estado)));
    const obt = estado.cartas.filter(c => c.obtenida).length;
    $('[data-n="pendientes"]').textContent = estado.cartas.length - obt;
    $('[data-n="obtenidas"]').textContent = obt;
}

function cartasFiltradas(vista = filtros.estado) {
    const q = norm(filtros.texto.trim());
    const lista = estado.cartas.filter(c => {
        if (filtros.set && c.set !== filtros.set) return false;
        if (vista === 'pendientes' && c.obtenida) return false;
        if (vista === 'obtenidas' && !c.obtenida) return false;
        if (q && !norm(`${c.nombre} ${c.set} ${c.nota} ${c.numero}`).includes(q)) return false;
        return true;
    });
    if (filtros.orden === 'nombre') lista.sort((a, b) => a.nombre.localeCompare(b.nombre) || a.numero - b.numero);
    else if (filtros.orden === 'numero') lista.sort((a, b) => a.numero - b.numero || a.set.localeCompare(b.set));
    else lista.sort((a, b) => a.set.localeCompare(b.set) || a.numero - b.numero || a.nombre.localeCompare(b.nombre));
    return lista;
}

function htmlGrupos(lista) {
    const totalSet = new Map(), obtSet = new Map();
    estado.cartas.forEach(c => {
        totalSet.set(c.set, (totalSet.get(c.set) || 0) + 1);
        if (c.obtenida) obtSet.set(c.set, (obtSet.get(c.set) || 0) + 1);
    });
    const grupos = new Map();
    lista.forEach(c => { if (!grupos.has(c.set)) grupos.set(c.set, []); grupos.get(c.set).push(c); });

    let html = '';
    for (const [set, cartas] of grupos) {
        const t = totalSet.get(set), o = obtSet.get(set) || 0, p = Math.round(o / t * 100);
        const clave = set;
        const cerrado = colapsados.has(clave);
        html += `
        <section class="seccion-set">
            <header class="set-cab">
                <h3 class="titulo-set"><button type="button" class="set-toggle" data-accion="colapsar" data-key="${esc(clave)}" aria-expanded="${!cerrado}">${ICONO.chevron}<span>${esc(set)}</span></button></h3>
                <div class="set-prog">
                    <span class="set-cont ${o === t ? 'completo' : ''}">${o}/${t}${o === t ? ' ✓' : ''}</span>
                    <div class="barra" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}" aria-label="Progreso de ${esc(set)}"><i style="width:${p}%"></i></div>
                </div>
            </header>
            ${cerrado ? '' : `<div class="grid-cartas">${cartas.map(htmlCarta).join('')}</div>`}
        </section>`;
    }
    return html;
}
function mensajeVacio() {
    const otra = filtros.estado === 'pendientes' ? 'obtenidas' : 'pendientes';
    const nombreOtra = otra === 'obtenidas' ? 'Cartas obtenidas' : 'Lista de deseos';
    const hayFiltro = filtros.texto.trim() || filtros.set;
    if (hayFiltro) {
        const enOtra = cartasFiltradas(otra).length;
        return `<p>Ninguna carta coincide con la búsqueda aquí.</p>` +
            (enOtra ? `<p><button type="button" class="enlace" data-accion="estado" data-valor="${otra}">Ver ${enOtra} coincidencia${enOtra > 1 ? 's' : ''} en «${nombreOtra}»</button></p>` : '');
    }
    return filtros.estado === 'pendientes'
        ? '<p><strong>¡No te queda ninguna carta pendiente!</strong></p><p>Puedes ver las que ya tienes en «Cartas obtenidas».</p>'
        : '<p><strong>Aún no has marcado ninguna carta como obtenida.</strong></p><p>Marca «¿La tengo?» en una carta de tu lista de deseos y aparecerá aquí.</p>';
}

function renderColeccion() {
    if (!estado.cartas.length) {
        el.contador.textContent = '';
        zoomLista = [];
        el.coleccion.innerHTML = `<div class="vacio-estado"><p><strong>Tu lista está vacía.</strong></p>
            <p>Añade tu primera carta con el formulario de arriba, o carga una lista guardada con «Cargar lista (importar)».</p></div>`;
        return;
    }
    const lista = cartasFiltradas();
    const totalVista = estado.cartas.filter(c => (filtros.estado === 'obtenidas') === c.obtenida).length;
    el.contador.textContent = `Mostrando ${lista.length} de ${totalVista} cartas`;
    zoomLista = lista.map(c => c.id);

    if (!lista.length) {
        el.coleccion.innerHTML = `<div class="vacio-estado">${mensajeVacio()}</div>`;
        return;
    }
    el.coleccion.innerHTML = filtros.orden === 'set'
        ? htmlGrupos(lista)
        : `<div class="seccion-set"><div class="grid-cartas">${lista.map(htmlCarta).join('')}</div></div>`;
}

function paginasEnPantalla() {
    const n = estado.config.paginas;
    if (unaPagina.matches) return [Math.min(Math.max(pagina, 1), n)];
    let izq = pagina % 2 === 0 ? pagina - 1 : pagina;
    izq = Math.max(1, Math.min(izq, n - 1));
    return [izq, izq + 1];
}

function htmlHueco(p, i, edicion) {
    const clave = `${p}_${i}`;
    const c = porId.get(estado.binder[clave]);
    if (c) {
        const apagada = edicion && !c.obtenida;
        return `<div class="hueco lleno ${apagada ? 'faltante' : ''} ${seleccion === c.id ? 'elegida' : ''}" data-accion="hueco" data-clave="${clave}"
                     role="button" tabindex="0" ${edicion ? 'draggable="true"' : ''}
                     aria-label="${esc(c.nombre)}, número ${esc(c.numero)}, ${c.obtenida ? 'la tengo' : 'pendiente'}. Hueco ${i}${edicion ? '. Pulsa para mover' : '. Pulsa para ampliar'}">
            ${htmlVisual(c)}
            ${apagada ? '<span class="falta">Falta</span>' : ''}
            ${edicion ? `<button type="button" class="quitar" data-accion="quitar" data-clave="${clave}" aria-label="Quitar ${esc(c.nombre)} del binder">×</button>` : ''}
        </div>`;
    }
    return edicion
        ? `<div class="hueco vacio" data-accion="hueco" data-clave="${clave}" role="button" tabindex="0" aria-label="Hueco vacío ${i}. Pulsa para añadir una carta"><span class="mas" aria-hidden="true">+</span><small aria-hidden="true">${i}</small></div>`
        : `<div class="hueco vacio" data-clave="${clave}" aria-hidden="true"></div>`;
}

function renderBinder() {
    const cfg = estado.config;
    const edicion = cfg.modoEdicion;
    const pags = paginasEnPantalla();
    pagina = pags[0];
    cfg.pagina = pagina;
    const n = cfg.paginas;

    el.seccionBinder.classList.toggle('en-edicion', edicion);
    $('#btn-modo-vista').setAttribute('aria-pressed', String(!edicion));
    $('#btn-modo-edicion').setAttribute('aria-pressed', String(edicion));
    el.selHuecos.value = String(cfg.huecos);

    el.libro.className = `libro ${edicion ? 'modo-edicion' : 'modo-vista'} ${seleccion ? 'colocando' : ''}`;
    el.libro.style.setProperty('--cols', DISTRIBUCIONES[cfg.huecos]);
    el.libro.innerHTML = pags.map(p => `
        <div class="hoja" data-pagina="${p}">
            <div class="hoja-num">Página ${p}</div>
            <div class="hoja-grid">${Array.from({ length: cfg.huecos }, (_, k) => htmlHueco(p, k + 1, edicion)).join('')}</div>
        </div>`).join('');

    el.infoPag.textContent = pags.length === 2 ? `Páginas ${pags[0]} – ${pags[1]} de ${n}` : `Página ${pags[0]} de ${n}`;
    el.btnAnt.disabled = pags[0] <= 1;
    el.btnSig.disabled = pags[pags.length - 1] >= n;
    el.irPag.max = n;
    el.binderCont.textContent = `${huecoDeCarta.size} cartas colocadas`;
}

function renderBarraSeleccion() {
    const c = porId.get(seleccion);
    el.barraSel.hidden = !c;
    if (c) el.textoSel.textContent = `Colocando: ${c.nombre} (Nº ${c.numero}). Toca un hueco del binder.`;
}

function alternarCampoSetNuevo() {
    const nuevo = el.set.value === NUEVO_SET;
    el.campoSetNuevo.hidden = !nuevo;
    el.setNuevo.required = nuevo;
}

el.set.addEventListener('change', () => {
    alternarCampoSetNuevo();
    if (el.set.value === NUEVO_SET) el.setNuevo.focus();
});

el.imagen.addEventListener('input', () => {
    const url = urlSegura(el.imagen.value);
    el.previa.hidden = !url;
    if (url) el.previaImg.src = url;
});
el.previaImg.addEventListener('error', () => { el.previa.hidden = true; });

function finalizarEdicion() {
    editandoId = null;
    el.submit.textContent = 'Agregar a la lista';
    el.submit.classList.remove('editando');
    el.cancelar.hidden = true;
    limpiarCamposCarta();
}

function limpiarCamposCarta() {
    el.nombre.value = ''; el.imagen.value = ''; el.nota.value = ''; el.numero.value = '';
    el.previa.hidden = true;
}

function prepararEdicion(id) {
    const c = porId.get(id);
    if (!c) return;
    editandoId = id;
    el.nombre.value = c.nombre;
    el.imagen.value = c.imagen;
    el.numero.value = c.numero;
    el.nota.value = c.nota;
    el.set.value = c.set;
    alternarCampoSetNuevo();
    el.previa.hidden = !c.imagen;
    if (c.imagen) el.previaImg.src = c.imagen;
    el.submit.textContent = '💾 Guardar cambios';
    el.submit.classList.add('editando');
    el.cancelar.hidden = false;
    el.form.scrollIntoView({ behavior: reducirMovimiento.matches ? 'auto' : 'smooth', block: 'center' });
    el.nombre.focus({ preventScroll: true });
}

function setElegido() {
    return el.set.value === NUEVO_SET ? el.setNuevo.value.trim() : el.set.value;
}

function existeDuplicado(c, ignorarId) {
    return estado.cartas.some(o => o.id !== ignorarId && o.numero === c.numero &&
        norm(o.set) === norm(c.set) && norm(o.nombre) === norm(c.nombre) && norm(o.nota) === norm(c.nota));
}

el.form.addEventListener('submit', e => {
    e.preventDefault();
    const nombre = el.nombre.value.trim();
    const set = setElegido();
    const numero = parseInt(el.numero.value, 10);
    const imagenBruta = el.imagen.value.trim();
    const imagen = urlSegura(imagenBruta);

    if (!nombre || !set || !Number.isFinite(numero)) return avisar('Revisa el nombre, el set y el número.', 'error');
    if (imagenBruta && !imagen) return avisar('El link de la imagen debe empezar por http:// o https://', 'error');

    const datos = { nombre, set, numero, imagen, nota: el.nota.value.trim() };
    if (existeDuplicado(datos, editandoId)) {
        return avisar(`Ya existe: ${nombre} (${numero}) en ${set}. Si es una variante, indícala en «Variante / nota».`, 'error');
    }

    if (editandoId) {
        mutar(() => Object.assign(porId.get(editandoId), datos));
        finalizarEdicion();
        avisar('Cambios guardados.', 'ok');
    } else {
        mutar(() => estado.cartas.push({ id: uid(), ...datos, obtenida: false }));
        limpiarCamposCarta();
        avisar(`Añadida: ${nombre}`, 'ok');
    }
    el.setNuevo.value = '';
    el.set.value = set;
    alternarCampoSetNuevo();
    el.nombre.focus();
});

function parsearLineas(texto) {
    const ok = [], mal = [];
    texto.split(/\r?\n/).map(s => s.trim()).filter(Boolean).forEach(l => {
        let m = l.match(/^#?(\d+)\s*[\s,;:.)\-–]+\s*(.+)$/);
        if (m) return ok.push({ numero: +m[1], nombre: m[2].trim() });
        m = l.match(/^(.+?)\s*[\s,;\-–#]+\s*(\d+)$/);
        if (m) return ok.push({ nombre: m[1].trim(), numero: +m[2] });
        mal.push(l);
    });
    return { ok, mal };
}
function añadirVarias() {
    const set = setElegido();
    if (!set) return avisar('Elige primero el set (o escribe uno nuevo) en el formulario.', 'error');
    const { ok, mal } = parsearLineas(el.masivo.value);
    if (!ok.length) return avisar('No he entendido ninguna línea. Usa «25 Pikachu» o «Pikachu, 25».', 'error');

    let nuevas = 0, repetidas = 0;
    mutar(() => {
        ok.forEach(({ nombre, numero }) => {
            const datos = { nombre, set, numero, imagen: '', nota: '' };
            if (existeDuplicado(datos, null)) { repetidas++; return; }
            estado.cartas.push({ id: uid(), ...datos, obtenida: false });
            nuevas++;
        });
    });
    el.setNuevo.value = ''; el.set.value = set; alternarCampoSetNuevo();
    el.masivo.value = mal.join('\n');
    let msg = `Añadidas ${nuevas} cartas a ${set}.`;
    if (repetidas) msg += ` ${repetidas} ya existían.`;
    if (mal.length) msg += ` ${mal.length} líneas no se entendieron (las he dejado en el cuadro).`;
    avisar(msg, nuevas ? 'ok' : 'error', null, 6500);
}

function borrarCarta(id) {
    const c = porId.get(id);
    if (!c) return;
    conDeshacer(`Eliminada: ${c.nombre}`, () => {
        estado.cartas = estado.cartas.filter(x => x.id !== id);
        for (const k of Object.keys(estado.binder)) if (estado.binder[k] === id) delete estado.binder[k];
    });
}

function exportar() {
    estado.config.ultimaCopia = Date.now();
    guardar();
    const blob = new Blob([JSON.stringify({ ...estado, exportado: new Date().toISOString() }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mis-cartas-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    renderResumen();
    avisar('Copia guardada en tu carpeta de descargas.', 'ok');
}

el.archivo.addEventListener('change', () => {
    const archivo = el.archivo.files[0];
    el.archivo.value = '';
    if (!archivo) return;
    const lector = new FileReader();
    lector.onerror = () => avisar('No se pudo leer el archivo.', 'error');
    lector.onload = () => {
        let bruto = null, nuevo = null;
        try { bruto = JSON.parse(lector.result); nuevo = normalizar(bruto); } catch (_) {}
        if (!nuevo) return avisar('El archivo no tiene un formato válido.', 'error');
        const eraArray = Array.isArray(bruto);
        conDeshacer(
            `Importadas ${nuevo.cartas.length} cartas${eraArray ? ' (el binder actual se ha mantenido)' : ''}. Se ha reemplazado tu lista.`,
            () => {
                if (eraArray) {
                    const previo = estado;
                    nuevo.config = previo.config;
                    nuevo.binder = {};
                    for (const [k, id] of Object.entries(previo.binder)) {
                        const vieja = previo.cartas.find(c => c.id === id);
                        const igual = vieja && nuevo.cartas.find(c => c.set === vieja.set && c.numero === vieja.numero && c.nombre === vieja.nombre);
                        if (igual) nuevo.binder[k] = igual.id;
                    }
                }
                estado = nuevo;
            }, 12000);
    };
    lector.readAsText(archivo, 'UTF-8');
});

function limpiarTodo() {
    if (!estado.cartas.length && !Object.keys(estado.binder).length) return avisar('No hay nada que limpiar.');
    conDeshacer('Lista y binder vaciados.', () => {
        const cfg = estado.config;
        estado = estadoVacio();
        estado.config = { ...cfg, pagina: 1 };
        pagina = 1;
    }, 12000);
}

const claveDe = id => huecoDeCarta.get(id);

function colocar(id, destino) {
    const previo = claveDe(id);
    if (previo === destino) { seleccion = null; render(); return; }
    const ocupante = estado.binder[destino];
    mutar(() => {
        if (previo) delete estado.binder[previo];
        if (ocupante && previo) estado.binder[previo] = ocupante;
        estado.binder[destino] = id;
        seleccion = null;
    });
}

function quitarDelBinder(clave) {
    mutar(() => { delete estado.binder[clave]; });
}

function cancelarSeleccion() { seleccion = null; render(); }

let navegando = false;
function irAPagina(destino, direccion) {
    if (navegando) return;
    const n = estado.config.paginas;
    destino = Math.max(1, Math.min(n, Math.round(destino) || 1));
    if (!unaPagina.matches && destino % 2 === 0) destino--;
    if (destino === pagina) return;
    const dir = direccion || (destino > pagina ? 'sig' : 'ant');
    if (reducirMovimiento.matches) { pagina = destino; guardar(); renderBinder(); return; }
    navegando = true;
    el.libro.classList.add('sale-' + dir);
    setTimeout(() => {
        pagina = destino; guardar(); renderBinder();
        el.libro.classList.add('entra');
        navegando = false;
        setTimeout(() => el.libro.classList.remove('entra'), 300);
    }, 260);
}
const paso = () => (unaPagina.matches ? 1 : 2);

function ordenParaAutocolocar(a, b) { return a.set.localeCompare(b.set) || a.numero - b.numero; }

function autocolocar(soloObtenidas) {
    const candidatas = estado.cartas.filter(c => !huecoDeCarta.has(c.id) && (!soloObtenidas || c.obtenida)).sort(ordenParaAutocolocar);
    if (!candidatas.length) return avisar(soloObtenidas ? 'No hay cartas obtenidas sin colocar.' : 'Todas las cartas ya están en el binder.');
    const { huecos, paginas } = estado.config;
    const foto = JSON.stringify(estado);
    let colocadas = 0;
    mutar(() => {
        for (let p = 1; p <= paginas && colocadas < candidatas.length; p++) {
            for (let h = 1; h <= huecos && colocadas < candidatas.length; h++) {
                const clave = `${p}_${h}`;
                if (!estado.binder[clave]) { estado.binder[clave] = candidatas[colocadas].id; colocadas++; }
            }
        }
    });
    const sobran = candidatas.length - colocadas;
    avisar(`Colocadas ${colocadas} cartas${sobran ? `; ${sobran} no caben (añade hojas)` : ''}.`, sobran ? 'error' : 'ok',
        { texto: 'Deshacer', fn: () => { estado = JSON.parse(foto); guardar(); render(); } }, 9000);
}

function vaciarBinder() {
    if (!huecoDeCarta.size) return avisar('El binder ya está vacío.');
    conDeshacer('Binder vaciado (las cartas siguen en tu lista).', () => { estado.binder = {}; }, 10000);
}

function añadirHoja() {
    mutar(() => { estado.config.paginas += 2; });
    avisar(`El binder tiene ahora ${estado.config.paginas} páginas.`, 'ok');
}

function quitarHoja() {
    const { paginas } = estado.config;
    if (paginas <= 2) return avisar('Un binder necesita al menos una hoja.', 'error');
    const ocupada = Object.keys(estado.binder).some(k => paginaDe(k) > paginas - 2);
    if (ocupada) return avisar('Las dos últimas páginas aún tienen cartas. Vacíalas primero.', 'error');
    mutar(() => { estado.config.paginas -= 2; });
}

function cambiarHuecos(nuevo) {
    const ocultas = Object.keys(estado.binder).filter(k => parseInt(k.split('_')[1], 10) > nuevo).length;
    mutar(() => { estado.config.huecos = nuevo; });
    if (ocultas) avisar(`${ocultas} cartas quedan ocultas con esta distribución (siguen guardadas: si vuelves a más huecos reaparecen).`, 'info', null, 7000);
}

function abrirSelector(clave) {
    huecoObjetivo = clave;
    const [p, h] = clave.split('_');
    el.selTitulo.textContent = `Elegir carta para la página ${p}, hueco ${h}`;
    el.selBuscar.value = '';
    renderSelector();
    el.dlgSel.showModal();
    bloquearScroll();
    el.selBuscar.focus();
}

function renderSelector() {
    const q = norm(el.selBuscar.value.trim());
    const lista = estado.cartas
        .filter(c => !huecoDeCarta.has(c.id) && (!q || norm(`${c.nombre} ${c.set} ${c.numero} ${c.nota}`).includes(q)))
        .sort((a, b) => ordenParaAutocolocar(a, b)).slice(0, 120);
    el.selLista.innerHTML = lista.length ? lista.map(c => `
        <button type="button" class="mini" data-accion="elegir" data-id="${esc(c.id)}" aria-label="${esc(c.nombre)}, número ${esc(c.numero)}, ${esc(c.set)}">
            <span class="visual">${htmlVisual(c)}</span>
            <small>${esc(c.nombre)} · Nº ${esc(c.numero)}</small>
        </button>`).join('') : `<p class="selector-vacio">No hay cartas sin colocar que coincidan.</p>`;
}
el.selBuscar.addEventListener('input', renderSelector);
function abrirZoom(id, lista) {
    zoomLista = lista && lista.length ? lista : [id];
    zoomPos = Math.max(0, zoomLista.indexOf(id));
    mostrarZoom();
    if (!el.dlgZoom.open) el.dlgZoom.showModal();
    bloquearScroll();
}

function mostrarZoom() {
    const c = porId.get(zoomLista[zoomPos]);
    if (!c) return el.dlgZoom.close();
    el.zoomVisual.innerHTML = htmlVisual(c);
    const clave = claveDe(c.id);
    el.zoomPie.innerHTML = `
        <span class="titulo">${esc(c.nombre)}</span>
        <span>${esc(c.set)} · Nº ${esc(c.numero)}${c.nota ? ' · ' + esc(c.nota) : ''}</span>
        <span class="suave">${c.obtenida ? '✓ La tengo' : 'Pendiente'}${clave ? ` · En el binder (pág. ${paginaDe(clave)})` : ''}${zoomLista.length > 1 ? ` · ${zoomPos + 1} de ${zoomLista.length}` : ''}</span>`;
    el.zoomAnt.disabled = zoomPos <= 0;
    el.zoomSig.disabled = zoomPos >= zoomLista.length - 1;
    el.zoomAnt.hidden = el.zoomSig.hidden = zoomLista.length <= 1;
}

function idsEnPantalla() {
    const ids = [];
    paginasEnPantalla().forEach(p => {
        for (let h = 1; h <= estado.config.huecos; h++) { const id = estado.binder[`${p}_${h}`]; if (id) ids.push(id); }
    });
    return ids;
}

[el.dlgZoom, el.dlgSel].forEach(d => {
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
    d.addEventListener('close', bloquearScroll);
});

function bloquearScroll() {
    document.documentElement.classList.toggle('sin-scroll', !!document.querySelector('dialog[open]'));
}

document.addEventListener('click', e => {
    const origen = e.target.closest('[data-accion]');
    if (!origen) return;
    const accion = origen.dataset.accion;
    if (accion === 'toggle') return;
    const id = origen.closest('[data-id]')?.dataset.id;

    switch (accion) {
        case 'tema': alternarTema(); break;
        case 'zoom': abrirZoom(id, zoomLista); break;
        case 'editar': prepararEdicion(id); break;
        case 'borrar': borrarCarta(id); break;
        case 'colapsar': {
            const k = origen.dataset.key;
            colapsados.has(k) ? colapsados.delete(k) : colapsados.add(k);
            renderColeccion();
            $$('[data-accion="colapsar"]').find(b => b.dataset.key === k)?.focus({ preventScroll: true });
            break;
        }
        case 'estado': filtros.estado = origen.dataset.valor; renderFiltros(); renderColeccion(); break;
        case 'cancelar-edicion': finalizarEdicion(); break;
        case 'añadir-masivo': añadirVarias(); break;
        case 'exportar': exportar(); break;
        case 'importar': el.archivo.click(); break;
        case 'limpiar': limpiarTodo(); break;

        case 'modo-vista': estado.config.modoEdicion = false; seleccion = null; guardar(); render(); break;
        case 'modo-edicion': estado.config.modoEdicion = true; guardar(); render(); break;
        case 'autocolocar-obtenidas': autocolocar(true); break;
        case 'autocolocar-todas': autocolocar(false); break;
        case 'vaciar-binder': vaciarBinder(); break;
        case 'add-hoja': añadirHoja(); break;
        case 'quitar-hoja': quitarHoja(); break;
        case 'pag-ant': irAPagina(pagina - paso(), 'ant'); break;
        case 'pag-sig': irAPagina(pagina + paso(), 'sig'); break;
        case 'cancelar-seleccion': cancelarSeleccion(); break;

        case 'quitar': quitarDelBinder(origen.dataset.clave); break;
        case 'hueco': {
            const clave = origen.dataset.clave;
            const idHueco = estado.binder[clave];
            const edicion = estado.config.modoEdicion;
            if (seleccion) {
                if (!edicion) break;
                idHueco === seleccion ? cancelarSeleccion() : colocar(seleccion, clave);
            } else if (idHueco) {
                if (edicion) { seleccion = idHueco; render(); }
                else abrirZoom(idHueco, idsEnPantalla());
            } else if (edicion) abrirSelector(clave);
            break;
        }
        case 'elegir': {
            const objetivo = huecoObjetivo;
            el.dlgSel.close();
            if (objetivo) colocar(origen.dataset.id, objetivo);
            break;
        }
        case 'cerrar-dialogo': origen.closest('dialog')?.close(); break;
        case 'zoom-ant': if (zoomPos > 0) { zoomPos--; mostrarZoom(); } break;
        case 'zoom-sig': if (zoomPos < zoomLista.length - 1) { zoomPos++; mostrarZoom(); } break;
    }
});

document.addEventListener('change', e => {
    const t = e.target;
    if (t.matches('input[data-accion="toggle"]')) {
        const id = t.closest('[data-id]')?.dataset.id;
        const c = porId.get(id);
        if (c) {
            const ahora = t.checked;
            conDeshacer(ahora ? `«${c.nombre}» movida a Cartas obtenidas.` : `«${c.nombre}» vuelve a tu lista de deseos.`,
                () => { c.obtenida = ahora; }, 5000);
        }
    } else if (t === el.fSet) { filtros.set = t.value; renderColeccion(); }
    else if (t === el.fOrden) { filtros.orden = t.value; renderColeccion(); }
    else if (t === el.selHuecos) cambiarHuecos(Number(t.value));
});

let temporizadorFiltro;
el.fTexto.addEventListener('input', () => {
    clearTimeout(temporizadorFiltro);
    temporizadorFiltro = setTimeout(() => { filtros.texto = el.fTexto.value; renderColeccion(); }, 120);
});

$('#form-ir').addEventListener('submit', e => { e.preventDefault(); irAPagina(Number(el.irPag.value)); });

document.addEventListener('keydown', e => {
    const t = e.target;
    if ((e.key === 'Enter' || e.key === ' ') && t.matches('[role="button"][data-accion]')) { e.preventDefault(); t.click(); return; }

    if (e.key === 'Escape' && seleccion && !document.querySelector('dialog[open]')) { cancelarSeleccion(); return; }

    const escribiendo = t.matches('input, textarea, select');
    if (el.dlgZoom.open) {
        if (e.key === 'ArrowLeft' && zoomPos > 0) { zoomPos--; mostrarZoom(); }
        if (e.key === 'ArrowRight' && zoomPos < zoomLista.length - 1) { zoomPos++; mostrarZoom(); }
        return;
    }
    if (escribiendo || document.querySelector('dialog[open]')) return;
    if (e.key === 'ArrowLeft') irAPagina(pagina - paso(), 'ant');
    if (e.key === 'ArrowRight') irAPagina(pagina + paso(), 'sig');
});

document.addEventListener('error', e => {
    if (e.target.matches?.('img.img-carta')) e.target.classList.add('rota');
}, true);

unaPagina.addEventListener('change', renderBinder);

document.addEventListener('dragstart', e => {
    const origen = e.target.closest?.('[draggable="true"]');
    if (!origen || !estado.config.modoEdicion) return;
    let id, desdeHueco = false;
    if (origen.classList.contains('hueco')) { id = estado.binder[origen.dataset.clave]; desdeHueco = true; }
    else id = origen.closest('[data-id]')?.dataset.id;
    if (!id) return;
    arrastre = { id, desdeHueco };
    e.dataTransfer.setData('text/plain', id);
    e.dataTransfer.effectAllowed = 'move';
});

function limpiarArrastre() {
    arrastre = null;
    $$('.hueco.sobre').forEach(h => h.classList.remove('sobre'));
    el.coleccion.classList.remove('soltar-quitar');
}

document.addEventListener('dragover', e => {
    if (!arrastre) return;
    const hueco = e.target.closest('.hueco');
    if (hueco && estado.config.modoEdicion) {
        e.preventDefault();
        $$('.hueco.sobre').forEach(h => h !== hueco && h.classList.remove('sobre'));
        hueco.classList.add('sobre');
    } else if (arrastre.desdeHueco && e.target.closest('#coleccion')) {
        e.preventDefault();
        el.coleccion.classList.add('soltar-quitar');
    }
});

document.addEventListener('drop', e => {
    if (!arrastre) return;
    const hueco = e.target.closest('.hueco');
    const { id, desdeHueco } = arrastre;
    if (hueco && estado.config.modoEdicion) { e.preventDefault(); limpiarArrastre(); colocar(id, hueco.dataset.clave); }
    else if (desdeHueco && e.target.closest('#coleccion')) { e.preventDefault(); const k = claveDe(id); limpiarArrastre(); if (k) quitarDelBinder(k); }
    else limpiarArrastre();
});
document.addEventListener('dragend', limpiarArrastre);

render();
if (seMigro) {
    guardar();
    avisar(`Tus datos anteriores se han migrado (${estado.cartas.length} cartas). Tu copia antigua sigue intacta en el navegador.`, 'ok', null, 8000);
}