/* Minhas Contas — app de viagem (funciona sem internet).
   Carrega o arquivo "dados para o celular" do sistema, guarda o que for lançado no próprio aparelho
   (IndexedDB) e gera o arquivo de volta, que o sistema importa (celular.py). Nada é enviado a servidor. */
(function () {
  'use strict';

  var MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  var estado = { dados: null, ops: [], ultimo: {}, enviadoEm: '' };
  // o que define um lançamento (mesma lista de celular.py): se mudar depois de importado, o app avisa
  var CAMPOS = ['op', 'tipo', 'descricao', 'valor', 'data', 'data_vencimento', 'pago', 'data_pagamento',
    'conta_corrente_id', 'cartao_id', 'parcelas', 'categoria', 'pessoa_id', 'observacao'];
  var tela = document.getElementById('tela');
  var vista = 'inicio';
  var filtro = { quais: 'abertas', mes: hoje().slice(0, 7), busca: '', conta: '' };

  // ── armazenamento ──────────────────────────────────────────
  function banco() {
    return new Promise(function (ok, falha) {
      var r = indexedDB.open('minhas-contas', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { falha(r.error); };
    });
  }
  function ler() {
    return banco().then(function (db) {
      return new Promise(function (ok, falha) {
        var r = db.transaction('kv').objectStore('kv').get('estado');
        r.onsuccess = function () { ok(r.result); };
        r.onerror = function () { falha(r.error); };
      });
    });
  }
  function gravar() {
    return banco().then(function (db) {
      return new Promise(function (ok, falha) {
        var t = db.transaction('kv', 'readwrite');
        t.objectStore('kv').put(estado, 'estado');
        t.oncomplete = function () { ok(); };
        t.onerror = function () { falha(t.error); };
      });
    }).catch(function () { avisar('ERRO: não consegui salvar no aparelho. Envie os dados ao computador.'); });
  }

  // ── utilidades ─────────────────────────────────────────────
  function hoje() {
    var d = new Date();
    return d.getFullYear() + '-' + dois(d.getMonth() + 1) + '-' + dois(d.getDate());
  }
  function dois(n) { return (n < 10 ? '0' : '') + n; }
  function br(d) { return d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : ''; }
  function moeda(v) { return (v < 0 ? '-' : '') + 'R$ ' + Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function numero(txt) {
    var t = String(txt || '').replace(/[^\d,.-]/g, '');
    if (t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(',', '.');
    var n = Math.round(parseFloat(t) * 100) / 100;
    return n > 0 ? n : 0;
  }
  function novoId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16); crypto.getRandomValues(b);
    return Array.prototype.map.call(b, function (x) { return dois(x.toString(16)); }).join('');
  }
  function somarMeses(d, n) {
    var a = +d.slice(0, 4), m = +d.slice(5, 7) - 1 + n, dia = +d.slice(8, 10);
    a += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    var max = new Date(a, m + 1, 0).getDate();
    return a + '-' + dois(m + 1) + '-' + dois(Math.min(dia, max));
  }
  // mesma regra de vencimento de cartão do sistema (app.py: calcular_vencimento_cartao)
  function vencCartao(data, cartao, parcela) {
    var a = +data.slice(0, 4), m = +data.slice(5, 7), dia = +data.slice(8, 10);
    var fech = cartao.dia_fechamento, venc = cartao.dia_vencimento;
    if (dia > Math.min(fech, new Date(a, m, 0).getDate())) m += 1;
    if (venc <= fech) m += 1;
    m += (parcela || 1) - 1;
    while (m > 12) { m -= 12; a += 1; }
    return a + '-' + dois(m) + '-' + dois(Math.min(venc, new Date(a, m, 0).getDate()));
  }
  function avisar(txt) {
    var a = document.getElementById('aviso');
    a.textContent = txt; a.hidden = false;
    clearTimeout(avisar.t); avisar.t = setTimeout(function () { a.hidden = true; }, 3500);
  }
  function porId(lista, id) { return (lista || []).filter(function (x) { return x.id === id; })[0]; }
  function nomeCC(id) { var c = porId(estado.dados.contas_correntes, id); return c ? c.nome : ''; }
  function nomeCartao(id) { var c = porId(estado.dados.cartoes, id); return c ? c.nome : ''; }
  function opcoes(lista, atual, vazio) {
    return (vazio != null ? '<option value="">' + esc(vazio) + '</option>' : '') + lista.map(function (x) {
      return '<option value="' + x.id + '"' + (x.id === atual ? ' selected' : '') + '>' + esc(x.nome) + '</option>';
    }).join('');
  }

  // ── visão combinada: dados do sistema + o que foi lançado no celular ──
  function parcelasLocais(op) {
    var n = op.parcelas || 1, cartao = op.cartao_id && porId(estado.dados.cartoes, op.cartao_id);
    var base = Math.round(op.valor / n * 100) / 100, resto = Math.round((op.valor - base * n) * 100) / 100;
    var lista = [];
    for (var i = 0; i < n; i++) {
      var paga = op.pago && !cartao && i === 0;
      lista.push({
        chave: op.uuid + ':' + i, uuid: op.uuid, local: true, indice: i,
        descricao: op.descricao + (n > 1 ? ' (' + (i + 1) + '/' + n + ')' : ''),
        valor: Math.round((base + (i === 0 ? resto : 0)) * 100) / 100, tipo: op.tipo, categoria: op.categoria,
        data_vencimento: cartao ? vencCartao(op.data, cartao, i + 1) : somarMeses(op.data_vencimento || op.data, i),
        cartao_id: op.cartao_id, status: paga ? 'pago' : 'pendente',
        data_pagamento: paga ? (op.data_pagamento || op.data) : null,
        conta_corrente_id: paga ? op.conta_corrente_id : null
      });
    }
    return lista;
  }

  // baixa/fatura que o computador já registrou não conta de novo
  function jaNoSistema(o) {
    if (o.op === 'pagamento') { var c = porId(estado.dados.contas, o.conta_id); return !!c && (c.status === 'pago' || c.status === 'quitada'); }
    if (o.op === 'fatura') { var f = porId(estado.dados.faturas, o.fatura_id); return !!f && f.status === 'paga'; }
    return !!o.alterado;
  }

  function itens() {
    var pagas = {}, faturasPagas = {};
    estado.ops.forEach(function (o) {
      if (jaNoSistema(o)) return;
      if (o.op === 'pagamento') pagas[o.conta_id] = o;
      if (o.op === 'fatura') faturasPagas[o.fatura_id] = o;
    });
    var lista = [];
    estado.dados.contas.forEach(function (c) {
      if (c.fatura_id) return;                       // entra pela fatura
      var i = Object.assign({ chave: 'c' + c.id }, c), p = pagas[c.id];
      if (p) Object.assign(i, { status: 'pago', valor: p.valor, data_pagamento: p.data, conta_corrente_id: p.conta_corrente_id, noCelular: true });
      lista.push(i);
    });
    estado.dados.faturas.forEach(function (f) {
      var p = faturasPagas[f.id];
      lista.push({
        chave: 'f' + f.id, fatura: f.id, descricao: f.descricao || ('Fatura ' + nomeCartao(f.cartao_id) + ' ' + dois(f.mes) + '/' + f.ano),
        valor: f.valor_total, tipo: 'pagar', data_vencimento: f.data_vencimento,
        status: (f.status === 'paga' || p) ? 'pago' : (f.data_vencimento < hoje() ? 'atrasado' : 'pendente'),
        data_pagamento: p ? p.data : f.data_pagamento, conta_corrente_id: p ? p.conta_corrente_id : f.conta_corrente_id, noCelular: !!p
      });
    });
    estado.ops.forEach(function (o) {
      if (o.op === 'lancamento' && !o.alterado) lista = lista.concat(parcelasLocais(o));
    });
    lista.forEach(function (i) {
      if (i.status === 'pendente' && i.data_vencimento < hoje() && !i.cartao_id) i.status = 'atrasado';
    });
    return lista;
  }

  function saldos() {
    var s = {};
    estado.dados.contas_correntes.forEach(function (c) { s[c.id] = c.saldo; });
    function mexe(id, v) { if (id in s) s[id] = Math.round((s[id] + v) * 100) / 100; }
    estado.ops.forEach(function (o) {
      if (jaNoSistema(o)) return;
      if (o.op === 'lancamento' && o.pago && !o.cartao_id) mexe(o.conta_corrente_id, (o.tipo === 'pagar' ? -1 : 1) * parcelasLocais(o)[0].valor);
      if (o.op === 'pagamento') mexe(o.conta_corrente_id, (o.tipo === 'pagar' ? -1 : 1) * o.valor);
      if (o.op === 'fatura') mexe(o.conta_corrente_id, -o.valor);
      if (o.op === 'transferencia') { mexe(o.origem_id, -o.valor); mexe(o.destino_id, o.valor); }
    });
    return s;
  }

  function linhaItem(i) {
    var aberta = i.status === 'pendente' || i.status === 'atrasado';
    var sub = [aberta ? 'vence ' + br(i.data_vencimento) : 'pago ' + br(i.data_pagamento || i.data_vencimento)];
    if (i.cartao_id) sub.push('cartão ' + nomeCartao(i.cartao_id));
    if (i.conta_corrente_id) sub.push(nomeCC(i.conta_corrente_id));
    else if (i.provisionada && i.conta_provisao_id) sub.push('provisionado em ' + nomeCC(i.conta_provisao_id));
    var tags = (i.status === 'atrasado' ? ' <span class="tag atr">atrasado</span>' : '') +
      (i.local ? ' <span class="tag">no celular</span>' : '') + (i.noCelular ? ' <span class="tag ok">pago no celular</span>' : '');
    var toca = aberta && !i.cartao_id && !(i.local && i.indice > 0);
    return '<div class="linha' + (toca ? ' toca" data-pagar="' + esc(i.chave) : '') + '">' +
      '<div class="esq"><div class="desc">' + esc(i.descricao) + '</div><div class="sub">' + esc(sub.join(' · ')) + tags + '</div></div>' +
      '<div class="val ' + (i.tipo === 'pagar' ? 'neg' : 'pos') + '">' + moeda(i.valor) + '</div></div>';
  }

  // ── telas ──────────────────────────────────────────────────
  var telas = {};

  telas.inicio = function () {
    var lista = itens(), mes = hoje().slice(0, 7), s = saldos();
    var abertas = lista.filter(function (i) { return (i.status === 'pendente' || i.status === 'atrasado') && !i.cartao_id; });
    var soma = function (l) { return l.reduce(function (t, i) { return t + i.valor; }, 0); };
    var doMes = abertas.filter(function (i) { return i.data_vencimento.slice(0, 7) <= mes; });
    var limite = new Date(); limite.setDate(limite.getDate() + 7);
    var ate = limite.getFullYear() + '-' + dois(limite.getMonth() + 1) + '-' + dois(limite.getDate());
    var proximas = abertas.filter(function (i) { return i.data_vencimento <= ate; })
      .sort(function (a, b) { return a.data_vencimento < b.data_vencimento ? -1 : 1; });
    var gasto = estado.ops.filter(function (o) { return o.op === 'lancamento' && o.tipo === 'pagar'; });
    tela.innerHTML =
      '<div class="cartoes">' +
      '<div class="cartao"><small>A pagar no mês</small><b class="neg">' + moeda(soma(doMes.filter(function (i) { return i.tipo === 'pagar'; }))) + '</b></div>' +
      '<div class="cartao"><small>A receber no mês</small><b class="pos">' + moeda(soma(doMes.filter(function (i) { return i.tipo === 'receber'; }))) + '</b></div>' +
      '<div class="cartao"><small>Gasto na viagem</small><b>' + moeda(soma(gasto)) + '</b></div></div>' +
      '<h2>Saldo das contas</h2><div class="caixa">' + estado.dados.contas_correntes.map(function (c) {
        return '<div class="linha"><div class="esq"><div class="desc">' + esc(c.nome) + '</div></div><div class="val ' + (s[c.id] < 0 ? 'neg' : '') + '">' + moeda(s[c.id]) + '</div></div>';
      }).join('') + '</div>' +
      '<h2>Atrasadas e próximos 7 dias</h2><div class="caixa">' +
      (proximas.map(linhaItem).join('') || '<div class="vazio">Nada vencendo.</div>') + '</div>';
  };

  telas.contas = function () {
    var lista = itens().filter(function (i) {
      var aberta = i.status === 'pendente' || i.status === 'atrasado';
      if (filtro.quais === 'abertas' && !aberta) return false;
      if (filtro.quais === 'pagas' && aberta) return false;
      var m = i.data_vencimento.slice(0, 7);
      if (m !== filtro.mes && !(i.status === 'atrasado' && filtro.mes === hoje().slice(0, 7) && m < filtro.mes)) return false;
      if (filtro.conta && i.conta_corrente_id !== +filtro.conta && !(aberta && i.provisionada && i.conta_provisao_id === +filtro.conta)) return false;
      return !filtro.busca || i.descricao.toLowerCase().indexOf(filtro.busca.toLowerCase()) >= 0;
    }).sort(function (a, b) { return a.data_vencimento < b.data_vencimento ? -1 : 1; });
    var total = function (t) { return lista.filter(function (i) { return i.tipo === t; }).reduce(function (s, i) { return s + i.valor; }, 0); };
    tela.innerHTML =
      '<div class="mes"><button data-mes="-1">‹</button><strong>' + MESES[+filtro.mes.slice(5, 7) - 1] + ' ' + filtro.mes.slice(0, 4) + '</strong><button data-mes="1">›</button></div>' +
      '<div class="opcoes">' + [['abertas', 'Abertas'], ['pagas', 'Pagas'], ['todas', 'Todas']].map(function (q) {
        return '<button data-quais="' + q[0] + '" class="' + (filtro.quais === q[0] ? 'ativo' : '') + '">' + q[1] + '</button>';
      }).join('') + '</div>' +
      '<label>Conta</label><select id="fConta">' + opcoes(estado.dados.contas_correntes, +filtro.conta || null, 'Todas') + '</select>' +
      '<label>Descrição</label><input id="fBusca" type="search" value="' + esc(filtro.busca) + '" placeholder="Buscar…">' +
      '<h2>' + lista.length + ' registro(s) · pagar ' + moeda(total('pagar')) + ' · receber ' + moeda(total('receber')) + '</h2>' +
      '<div class="caixa">' + (lista.map(linhaItem).join('') || '<div class="vazio">Nada neste filtro.</div>') + '</div>';
    document.getElementById('fConta').onchange = function () { filtro.conta = this.value; telas.contas(); };
    document.getElementById('fBusca').onchange = function () { filtro.busca = this.value; telas.contas(); };
  };

  var form = null;

  function formVazio() {
    return { uuid: null, tipo: 'pagar', forma: 'pago', valor: '', descricao: '', data: hoje(), data_vencimento: hoje(),
      categoria: '', pessoa_id: estado.ultimo.pessoa_id || null, conta_corrente_id: estado.ultimo.cc || null,
      cartao_id: estado.ultimo.cartao || null, parcelas: 1, observacao: '', foto: null, origem_id: null, destino_id: null };
  }

  function campoFoto(foto) {
    return '<label>Comprovante (foto ou PDF)</label><input type="file" id="nFoto" accept="image/*,application/pdf">' +
      (foto ? '<div class="sub">Anexado: ' + esc(foto.nome) + '</div>' : '');
  }

  function lerFoto(arquivo) {
    return new Promise(function (ok, falha) {
      var leitor = new FileReader();
      leitor.onerror = falha;
      leitor.onload = function () {
        var url = leitor.result;
        if (arquivo.type.indexOf('image/') !== 0) {
          if (arquivo.size > 5 * 1024 * 1024) return falha(new Error('grande'));
          return ok({ nome: arquivo.name, mime: arquivo.type, dados: url.split(',')[1] });
        }
        var img = new Image();
        img.onerror = falha;
        img.onload = function () {                       // reduz a foto para não encher o aparelho
          var k = Math.min(1, 1600 / Math.max(img.width, img.height));
          var c = document.createElement('canvas');
          c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          ok({ nome: arquivo.name.replace(/\.\w+$/, '') + '.jpg', mime: 'image/jpeg', dados: c.toDataURL('image/jpeg', 0.75).split(',')[1] });
        };
        img.src = url;
      };
      leitor.readAsDataURL(arquivo);
    });
  }

  function ligarFoto(alvo) {
    var campo = document.getElementById('nFoto');
    if (!campo) return;
    campo.onchange = function () {
      if (!campo.files[0]) return;
      lerFoto(campo.files[0]).then(function (f) { alvo.foto = f; avisar('Comprovante anexado.'); })
        .catch(function () { campo.value = ''; avisar('Não consegui ler o arquivo (PDF até 5 MB).'); });
    };
  }

  function coletar() {
    var campos = { nValor: 'valor', nDesc: 'descricao', nData: 'data', nVenc: 'data_vencimento', nCat: 'categoria', nObs: 'observacao' };
    Object.keys(campos).forEach(function (id) { var e = document.getElementById(id); if (e) form[campos[id]] = e.value; });
    var numeros = { nPessoa: 'pessoa_id', nConta: 'conta_corrente_id', nCartao: 'cartao_id', nOrigem: 'origem_id', nDestino: 'destino_id' };
    Object.keys(numeros).forEach(function (id) { var e = document.getElementById(id); if (e) form[numeros[id]] = +e.value || null; });
    var p = document.getElementById('nParc'); if (p) form.parcelas = Math.min(60, Math.max(1, parseInt(p.value, 10) || 1));
  }

  telas.novo = function () {
    if (!form) form = formVazio();
    var f = form, d = estado.dados, t = f.tipo;
    var botoes = function (nome, atual, pares) {
      return '<div class="opcoes">' + pares.map(function (p) {
        return '<button data-' + nome + '="' + p[0] + '" class="' + (atual === p[0] ? 'ativo' : '') + '">' + p[1] + '</button>';
      }).join('') + '</div>';
    };
    var html = '<div class="caixa pad">' + botoes('tipo', t, [['pagar', 'Despesa'], ['receber', 'Receita'], ['transf', 'Transferência']]) +
      '<label>Valor (R$)</label><input id="nValor" class="grande" inputmode="decimal" placeholder="0,00" value="' + esc(f.valor) + '">';
    if (t === 'transf') {
      html += '<label>De</label><select id="nOrigem">' + opcoes(d.contas_correntes, f.origem_id, '— conta de origem —') + '</select>' +
        '<label>Para</label><select id="nDestino">' + opcoes(d.contas_correntes, f.destino_id, '— conta de destino —') + '</select>' +
        '<label>Data</label><input id="nData" type="date" value="' + f.data + '">' +
        '<label>Descrição (opcional)</label><input id="nDesc" value="' + esc(f.descricao) + '">';
    } else {
      var tipoCat = t === 'pagar' ? 'despesa' : 'receita';   // mesma regra do sistema (static/js/app.js)
      var cats = d.categorias.filter(function (c) { return !c.tipo || c.tipo === 'ambos' || c.tipo === tipoCat; });
      html += '<label>Descrição</label><input id="nDesc" value="' + esc(f.descricao) + '">' +
        '<label>Categoria</label><select id="nCat"><option value="">— sem categoria —</option>' + cats.map(function (c) {
          return '<option' + (c.nome === f.categoria ? ' selected' : '') + '>' + esc(c.nome) + '</option>';
        }).join('') + '</select>' +
        '<label>Data</label><input id="nData" type="date" value="' + f.data + '">' +
        '<label>Como foi</label>' + botoes('forma', f.forma, t === 'pagar'
          ? [['pago', 'Paguei'], ['cartao', 'Cartão'], ['vencer', 'A vencer']]
          : [['pago', 'Recebi'], ['vencer', 'A receber']]);
      if (f.forma === 'pago') html += '<label>Conta</label><select id="nConta">' + opcoes(d.contas_correntes, f.conta_corrente_id, '— selecione a conta —') + '</select>';
      if (f.forma === 'cartao') html += '<label>Cartão</label><select id="nCartao">' + opcoes(d.cartoes, f.cartao_id, '— selecione o cartão —') + '</select>';
      if (f.forma === 'vencer') html += '<label>Vencimento</label><input id="nVenc" type="date" value="' + f.data_vencimento + '">';
      if (f.forma !== 'pago') html += '<label>Parcelas (o valor acima é o total)</label><input id="nParc" type="number" min="1" max="60" inputmode="numeric" value="' + f.parcelas + '">';
      html += '<label>Pessoa</label><select id="nPessoa">' + opcoes(d.pessoas, f.pessoa_id, '— ninguém —') + '</select>' +
        '<label>Observação</label><input id="nObs" value="' + esc(f.observacao) + '">' + campoFoto(f.foto);
    }
    tela.innerHTML = html + '<button class="btn" id="nSalvar">' + (f.uuid ? 'Salvar alteração' : 'Salvar') + '</button>' +
      (f.uuid ? '<button class="btn sec" data-ir="novo">Cancelar edição</button>' : '') + '</div>';
    ligarFoto(f);
    document.getElementById('nSalvar').onclick = salvarNovo;
  };

  function salvarNovo() {
    coletar();
    var f = form, valor = numero(f.valor), op;
    if (!valor) return avisar('Informe o valor.');
    if (!f.data) return avisar('Informe a data.');
    if (f.tipo === 'transf') {
      if (!f.origem_id || !f.destino_id || f.origem_id === f.destino_id) return avisar('Escolha duas contas diferentes.');
      op = { op: 'transferencia', origem_id: f.origem_id, destino_id: f.destino_id, valor: valor, data: f.data, descricao: f.descricao.trim() };
    } else {
      if (!f.descricao.trim()) return avisar('Informe a descrição.');
      if (f.forma === 'pago' && !f.conta_corrente_id) return avisar('Selecione a conta usada.');
      if (f.forma === 'cartao' && !f.cartao_id) return avisar('Selecione o cartão.');
      var cartao = f.forma === 'cartao' && f.tipo === 'pagar';
      // ao editar algo já pago, a data da baixa e o vencimento informados antes não se perdem
      var antigo = estado.ops.filter(function (o) { return o.uuid === f.uuid; })[0], pagoEm = f.data, venceEm = f.data;
      if (antigo && antigo.pago && f.forma === 'pago') {
        if (antigo.data_pagamento && antigo.data_pagamento !== antigo.data) pagoEm = antigo.data_pagamento;
        if (antigo.data_vencimento && antigo.data_vencimento !== antigo.data) venceEm = antigo.data_vencimento;
      }
      op = { op: 'lancamento', tipo: f.tipo, descricao: f.descricao.trim(), valor: valor, data: f.data, categoria: f.categoria,
        pessoa_id: f.pessoa_id, observacao: f.observacao.trim(), foto: f.foto, pago: f.forma === 'pago',
        data_pagamento: f.forma === 'pago' ? pagoEm : null, conta_corrente_id: f.forma === 'pago' ? f.conta_corrente_id : null,
        cartao_id: cartao ? f.cartao_id : null, parcelas: f.forma === 'pago' ? 1 : f.parcelas,
        data_vencimento: f.forma === 'vencer' ? f.data_vencimento : venceEm };
      estado.ultimo = { pessoa_id: f.pessoa_id, cc: f.conta_corrente_id || estado.ultimo.cc, cartao: f.cartao_id || estado.ultimo.cartao };
    }
    op.uuid = f.uuid || novoId();
    var pos = estado.ops.map(function (o) { return o.uuid; }).indexOf(op.uuid);
    if (pos >= 0) estado.ops[pos] = op; else estado.ops.push(op);
    form = null;
    gravar().then(function () { avisar('Salvo no celular.'); ir('inicio'); });
  }

  function descreverOp(o) {
    if (o.op === 'transferencia') return { titulo: o.descricao || 'Transferência', sub: br(o.data) + ' · ' + nomeCC(o.origem_id) + ' → ' + nomeCC(o.destino_id), cls: '' };
    if (o.op === 'lancamento') {
      var onde = o.cartao_id ? 'cartão ' + nomeCartao(o.cartao_id) : o.pago ? nomeCC(o.conta_corrente_id) : 'vence ' + br(o.data_vencimento);
      return { titulo: o.descricao, sub: br(o.data) + ' · ' + onde + (o.parcelas > 1 ? ' · ' + o.parcelas + 'x' : '') + (o.foto ? ' · com comprovante' : '') +
        (o.alterado ? ' · ALTERADO depois de importado: ajuste no sistema e apague aqui' : ''), cls: o.tipo === 'pagar' ? 'neg' : 'pos' };
    }
    return { titulo: o.descricao, sub: br(o.data) + ' · ' + (o.op === 'fatura' ? 'fatura paga' : 'baixa') + ' · ' + nomeCC(o.conta_corrente_id), cls: o.tipo === 'receber' ? 'pos' : 'neg' };
  }

  telas.lancados = function () {
    var ops = estado.ops.slice().reverse();
    tela.innerHTML = '<h2>' + ops.length + ' lançamento(s) neste celular</h2><div class="caixa">' + (ops.map(function (o) {
      var d = descreverOp(o);
      return '<div class="linha"><div class="esq"><div class="desc">' + esc(d.titulo) + '</div><div class="sub">' + esc(d.sub) + '</div></div>' +
        '<div><div class="val ' + d.cls + '">' + moeda(o.valor) + '</div>' +
        (o.op === 'lancamento' ? '<button class="btn sec mini" data-editar="' + o.uuid + '">Editar</button> ' : '') +
        '<button class="btn sec mini" data-apagar="' + o.uuid + '">Apagar</button></div></div>';
    }).join('') || '<div class="vazio">Nada lançado ainda. Toque em ＋.</div>') + '</div>';
  };

  telas.dados = function () {
    var d = estado.dados;
    tela.innerHTML =
      '<div class="caixa pad"><strong>1. Carregar dados do sistema</strong>' +
      '<p class="sub">No computador: App Celular › Baixar dados para o celular. Depois escolha o arquivo aqui.</p>' +
      '<input type="file" id="dArq" accept=".json,.txt,application/json">' +
      (d ? '<p class="sub">Dados de ' + esc(d.gerado_em) + ' · ' + d.contas.length + ' contas.</p>' : '') + '</div>' +
      (d ? '<div class="caixa pad"><strong>2. Enviar ao computador</strong>' +
        '<p class="sub">Gera o arquivo com os ' + estado.ops.length + ' lançamento(s). Envie na volta (ou de vez em quando, como cópia de segurança).' +
        (estado.enviadoEm ? ' Último envio: ' + esc(estado.enviadoEm) + '.' : '') + '</p>' +
        '<button class="btn" id="dEnviar">Enviar / compartilhar</button><button class="btn sec" id="dBaixar">Baixar o arquivo</button></div>' : '') +
      '<div class="caixa pad"><strong>Instalar no celular</strong>' +
      '<p class="sub">Android (Chrome): menu ⋮ › Instalar app. iPhone (Safari): Compartilhar › Adicionar à Tela de Início.</p>' +
      '<p class="sub">Os dados ficam só neste aparelho. Não limpe os dados do navegador antes de enviar ao computador.</p></div>';
    document.getElementById('dArq').onchange = carregar;
    if (!d) return;
    document.getElementById('dEnviar').onclick = function () { enviar(true); };
    document.getElementById('dBaixar').onclick = function () { enviar(false); };
  };

  function carregar() {
    var arq = this.files[0];
    if (!arq) return;
    arq.text().then(function (txt) {
      var p = JSON.parse(txt.replace(/^﻿/, ''));
      if (p.formato !== 'contas-celular') throw new Error('formato');
      var ja = {};
      (p.importados || []).forEach(function (u) { ja[u] = true; });
      var antes = estado.ops.length, gravados = p.importados_dados || {}, alterados = 0;
      var mudou = function (o) {
        var g = gravados[o.uuid];
        return !!g && CAMPOS.some(function (k) { return (g[k] == null ? null : g[k]) !== (o[k] == null ? null : o[k]); });
      };
      // sai o que o computador já tem; fica (marcado) o que foi mexido no celular depois de importado
      estado.ops = estado.ops.filter(function (o) {
        if (!ja[o.uuid]) return true;
        o.alterado = mudou(o);
        if (o.alterado) alterados += 1;
        return o.alterado;
      });
      estado.dados = p; form = null;
      return gravar().then(function () {
        avisar('Dados carregados.' + (antes > estado.ops.length ? ' ' + (antes - estado.ops.length) + ' já importado(s) saíram da lista.' : '') +
          (alterados ? ' ATENÇÃO: ' + alterados + ' alterado(s) depois de importado(s), veja em Lançados.' : ''));
        ir('inicio');
      });
    }).catch(function () { avisar('Este não é o arquivo de dados gerado pelo sistema.'); });
  }

  function enviar(compartilhar) {
    if (!estado.ops.length) return avisar('Não há lançamentos para enviar.');
    var texto = JSON.stringify({ formato: 'contas-celular-retorno', versao: 1, exportado_em: new Date().toISOString(), operacoes: estado.ops });
    var nome = 'lancamentos-celular-' + hoje().replace(/-/g, '') + '.txt';   // .txt: o compartilhamento do Android não aceita .json
    var marcar = function () { estado.enviadoEm = br(hoje()); gravar().then(function () { telas[vista](); }); };
    var arquivo = new File([texto], nome, { type: 'text/plain' });
    if (compartilhar && navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      navigator.share({ files: [arquivo], title: nome }).then(marcar).catch(function () { });
      return;
    }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(arquivo); a.download = nome;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    marcar();
  }

  // ── folha de pagamento ─────────────────────────────────────
  function abrirPagamento(chave) {
    var i = itens().filter(function (x) { return x.chave === chave; })[0];
    if (!i) return;
    var pg = { foto: null };
    var folha = document.getElementById('folha');
    document.getElementById('folhaCaixa').innerHTML =
      '<strong>' + (i.tipo === 'pagar' ? 'Registrar pagamento' : 'Registrar recebimento') + '</strong>' +
      '<p class="sub">' + esc(i.descricao) + ' · vence ' + br(i.data_vencimento) + '</p>' +
      '<label>Valor pago (R$)</label><input id="pValor" class="grande" inputmode="decimal" value="' + i.valor.toFixed(2).replace('.', ',') + '"' + (i.fatura ? ' readonly' : '') + '>' +
      '<label>Data</label><input id="pData" type="date" value="' + hoje() + '">' +
      '<label>Conta</label><select id="pConta">' + opcoes(estado.dados.contas_correntes, i.conta_provisao_id || estado.ultimo.cc || null, '— selecione a conta —') + '</select>' +
      (i.fatura ? '' : campoFoto(null)) +
      '<button class="btn" id="pOk">Confirmar</button><button class="btn sec" id="pNao">Cancelar</button>';
    folha.hidden = false;
    ligarFoto(pg);
    document.getElementById('pNao').onclick = function () { folha.hidden = true; };
    document.getElementById('pOk').onclick = function () {
      var valor = i.fatura ? i.valor : numero(document.getElementById('pValor').value);
      var data = document.getElementById('pData').value, cc = +document.getElementById('pConta').value;
      if (!valor || !data) return avisar('Informe o valor e a data.');
      if (!cc) return avisar('Selecione a conta usada.');
      if (i.local) {
        var o = estado.ops.filter(function (x) { return x.uuid === i.uuid; })[0];
        if (o.parcelas > 1) return avisar('Conta parcelada lançada no celular: baixe pelo computador depois de importar.');
        Object.assign(o, { pago: true, valor: valor, data_pagamento: data, conta_corrente_id: cc, foto: pg.foto || o.foto });
      } else if (i.fatura) {
        estado.ops.push({ uuid: novoId(), op: 'fatura', fatura_id: i.fatura, descricao: i.descricao, valor: valor, data: data, conta_corrente_id: cc });
      } else {
        estado.ops.push({ uuid: novoId(), op: 'pagamento', conta_id: i.id, descricao: i.descricao, tipo: i.tipo, valor: valor, valor_conta: i.valor, data: data, conta_corrente_id: cc, foto: pg.foto });
      }
      estado.ultimo.cc = cc;
      folha.hidden = true;
      gravar().then(function () { avisar('Baixa salva no celular.'); desenhar(); });
    };
  }

  // ── navegação ──────────────────────────────────────────────
  function desenhar() {
    if (!estado.dados && vista !== 'dados') vista = 'dados';
    document.querySelectorAll('.rodape button').forEach(function (b) { b.classList.toggle('ativo', b.dataset.ir === vista); });
    var selo = document.getElementById('selo');
    selo.hidden = !estado.ops.length; selo.textContent = estado.ops.length;
    document.getElementById('subtitulo').textContent = estado.dados ? 'dados de ' + br(estado.dados.gerado_em.slice(0, 10)) : 'sem dados';
    telas[vista]();
  }
  function ir(v) { vista = v; window.scrollTo(0, 0); desenhar(); }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-ir],[data-pagar],[data-mes],[data-quais],[data-tipo],[data-forma],[data-editar],[data-apagar]');
    if (!b) return;
    var d = b.dataset;
    if (d.ir) { if (d.ir === 'novo') form = null; ir(d.ir); }
    else if (d.pagar) abrirPagamento(d.pagar);
    else if (d.mes) { filtro.mes = somarMeses(filtro.mes + '-01', +d.mes).slice(0, 7); telas.contas(); }
    else if (d.quais) { filtro.quais = d.quais; telas.contas(); }
    else if (d.tipo) { coletar(); form.tipo = d.tipo; if (d.tipo === 'receber' && form.forma === 'cartao') form.forma = 'pago'; form.categoria = ''; telas.novo(); }
    else if (d.forma) { coletar(); form.forma = d.forma; telas.novo(); }
    else if (d.editar) {
      var o = estado.ops.filter(function (x) { return x.uuid === d.editar; })[0];
      form = Object.assign(formVazio(), o, { valor: o.valor.toFixed(2).replace('.', ','), forma: o.cartao_id ? 'cartao' : o.pago ? 'pago' : 'vencer' });
      vista = 'novo'; desenhar();
    } else if (d.apagar) {
      if (!confirm('Apagar este lançamento do celular?')) return;
      estado.ops = estado.ops.filter(function (x) { return x.uuid !== d.apagar; });
      gravar().then(desenhar);
    }
  });

  ler().then(function (salvo) {
    if (salvo) estado = salvo;
    desenhar();
  }).catch(function () { desenhar(); avisar('Este navegador não deixa guardar dados (aba anônima?).'); });

  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () { });
})();
