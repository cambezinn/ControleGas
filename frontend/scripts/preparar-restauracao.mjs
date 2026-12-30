// Confere um backup do ControleGas e prepara a restauração. Não se conecta a nada: só lê o ZIP e escreve uma pasta.
//
//   npm run preparar-restauracao -- <backup.zip> <pasta-nova>
//
// Cria na pasta: restaurar.sql, conferir.sql, contas.txt e assinaturas/. Passo a passo em docs/publicacao.md.
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { unzipSync } from 'fflate'

const FORMATO = 'controlegas-backup'
const VERSOES = [1]
const POR_BLOCO = 500 // linhas por INSERT

/** Lê e confere o ZIP: formato, versão, SHA-256 de cada arquivo e se nada falta. */
export function lerBackup(zip) {
  let arquivos
  try {
    arquivos = unzipSync(zip)
  } catch {
    throw new Error('O arquivo está corrompido ou não é um ZIP.')
  }
  const json = (nome) => {
    if (!arquivos[nome]) throw new Error(`Falta ${nome} no backup.`)
    return JSON.parse(new TextDecoder().decode(arquivos[nome]))
  }
  const manifesto = json('manifesto.json')
  if (manifesto.formato !== FORMATO) throw new Error('Este arquivo não é um backup do ControleGas.')
  if (!VERSOES.includes(manifesto.versao_formato)) {
    throw new Error(`Formato ${manifesto.versao_formato} não suportado por esta versão do projeto.`)
  }
  for (const [nome, { sha256 }] of Object.entries(manifesto.arquivos)) {
    if (!arquivos[nome]) throw new Error(`Falta ${nome} no backup.`)
    if (createHash('sha256').update(arquivos[nome]).digest('hex') !== sha256) throw new Error(`${nome} foi alterado ou está corrompido.`)
  }
  if (!manifesto.arquivos['dados.json']) throw new Error('O manifesto não cita dados.json.')
  const dados = json('dados.json')
  const assinaturas = new Map()
  for (const { nome, existe } of dados.assinaturas) {
    if (!existe) continue
    if (!manifesto.arquivos[`assinaturas/${nome}`]) throw new Error(`Falta a assinatura ${nome} no backup.`)
    if (!/^[\w-][\w.-]*$/.test(nome)) throw new Error(`Nome de assinatura inválido: ${nome}`)
    assinaturas.set(nome, arquivos[`assinaturas/${nome}`])
  }
  return { manifesto, dados, assinaturas }
}

/** Valor como texto SQL que nada dentro dele consegue encerrar. */
function literal(valor) {
  const texto = JSON.stringify(valor)
  let marca
  do marca = `$b${randomBytes(8).toString('hex')}$`
  while (texto.includes(marca))
  return `${marca}${texto}${marca}`
}

const numero = (n) => {
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(`Número inválido no backup: ${n}`)
  return n
}

export function sqlDeRestauracao({ dados, manifesto }) {
  const blocos = []
  for (const parte of ['contas', 'operacoes', 'etapas', 'historico', 'clientes']) {
    for (let i = 0; i < dados[parte].length; i += POR_BLOCO) {
      blocos.push(`insert into _backup values ('${parte}', ${literal(dados[parte].slice(i, i + POR_BLOCO))}::jsonb);`)
    }
  }
  const sequencia = (tabela, coluna, ultimo) =>
    ultimo == null ? '' : `select setval(pg_get_serial_sequence('public.${tabela}', '${coluna}'), ${numero(ultimo)});`

  return `-- Restauração do backup de ${manifesto.gerado_em}. Só para um projeto NOVO, com as migrações aplicadas
-- e as contas de contas.txt já criadas. Se algo falhar, nada é gravado.
begin;

do $$
begin
  if exists (select 1 from public.operacoes) or exists (select 1 from public.etapas) or exists (select 1 from public.operacoes_historico) then
    raise exception 'Este banco já tem operações. A restauração só pode ser feita em um projeto novo: nada foi alterado.';
  end if;
end
$$;

create temp table _backup (parte text, dados jsonb) on commit drop;
${blocos.join('\n')}

-- Contas: ligadas pelo login, porque no projeto novo cada uma tem outro identificador.
create temp table _contas on commit drop as
select c.id as id_antigo, u.id as id_novo, c.nome, c.login, c.papel, c.ativo, c.oculto, c.criado_em
  from _backup b
  cross join lateral jsonb_to_recordset(b.dados)
    as c(id uuid, nome text, login text, papel public.papel, ativo boolean, oculto boolean, criado_em timestamptz)
  left join auth.users u on lower(u.email) = c.login || '@controlegas.invalid'
 where b.parte = 'contas';

do $$
declare
  v_faltam text;
begin
  select string_agg(login, ', ' order by login) into v_faltam from _contas where id_novo is null;
  if v_faltam is not null then
    raise exception 'Crie antes estas contas em Authentication (e-mail <login>@controlegas.invalid): %. Nada foi alterado.', v_faltam;
  end if;
end
$$;

insert into public.perfis (id, nome, login, papel, ativo, oculto, criado_em)
select id_novo, nome, login, papel, ativo, oculto, criado_em from _contas
on conflict (id) do update
  set nome = excluded.nome, login = excluded.login, papel = excluded.papel,
      ativo = excluded.ativo, oculto = excluded.oculto, criado_em = excluded.criado_em;

insert into public.operacoes (numero, cliente_nome, prontosoft_id, endereco, status, criado_por, criado_em, versao, chave, reabertura)
overriding system value
select o.numero, o.cliente_nome, o.prontosoft_id, o.endereco, o.status, c.id_novo, o.criado_em, o.versao, o.chave, o.reabertura
  from _backup b
  cross join lateral jsonb_to_recordset(b.dados)
    as o(numero bigint, cliente_nome text, prontosoft_id bigint, endereco text, status text, criado_por uuid,
         criado_em timestamptz, versao integer, chave uuid, reabertura jsonb)
  left join _contas c on c.id_antigo = o.criado_por
 where b.parte = 'operacoes';

insert into public.etapas (operacao_numero, tipo, data, linhas, observacao, assinatura_path, assinado_em, registrado_por,
                           registrado_por_nome, emitido_em, atualizado_em, assinatura_invalidada_em, corrigido_em)
select e.operacao_numero, e.tipo, e.data, e.linhas, e.observacao, e.assinatura_path, e.assinado_em, c.id_novo,
       e.registrado_por_nome, e.emitido_em, e.atualizado_em, e.assinatura_invalidada_em, e.corrigido_em
  from _backup b
  cross join lateral jsonb_to_recordset(b.dados)
    as e(operacao_numero bigint, tipo text, data timestamptz, linhas jsonb, observacao text, assinatura_path text,
         assinado_em timestamptz, registrado_por uuid, registrado_por_nome text, emitido_em timestamptz,
         atualizado_em timestamptz, assinatura_invalidada_em timestamptz, corrigido_em timestamptz)
  left join _contas c on c.id_antigo = e.registrado_por
 where b.parte = 'etapas';

-- "dados" volta exatamente como era, inclusive os identificadores antigos das contas.
insert into public.operacoes_historico (id, operacao_numero, acao, dados, alterado_por, alterado_por_nome, criado_em, motivo)
overriding system value
select h.id, h.operacao_numero, h.acao, h.dados, c.id_novo, h.alterado_por_nome, h.criado_em, coalesce(h.motivo, '')
  from _backup b
  cross join lateral jsonb_to_recordset(b.dados)
    as h(id bigint, operacao_numero bigint, acao text, dados jsonb, alterado_por uuid, alterado_por_nome text, criado_em timestamptz, motivo text)
  left join _contas c on c.id_antigo = h.alterado_por
 where b.parte = 'historico';

insert into public.clientes (id, razao, fantasia, cidade, uf)
select c.id, c.razao, c.fantasia, c.cidade, c.uf
  from _backup b
  cross join lateral jsonb_to_recordset(b.dados) as c(id bigint, razao text, fantasia text, cidade text, uf text)
 where b.parte = 'clientes'
on conflict (id) do nothing;

update public.clientes_sync
   set atualizado_em = (${literal(dados.clientes_atualizados_em)}::jsonb #>> '{}')::timestamptz,
       total = (select count(*) from public.clientes)
 where id;

-- A numeração continua de onde parou: nenhum protocolo se repete.
${sequencia('operacoes', 'numero', dados.ultimo_numero)}
${sequencia('operacoes_historico', 'id', dados.ultimo_historico)}

commit;
`
}

export function sqlDeConferencia({ manifesto: { totais }, assinaturas }) {
  const linha = (item, esperado, consulta) => `select '${item}' as item, ${esperado} as esperado, (${consulta}) as encontrado`
  const nomes = `jsonb_array_elements_text(${literal([...assinaturas.keys()])}::jsonb)`
  return `-- Só lê. Depois de restaurar e enviar as assinaturas, "situacao" deve ser OK em todas as linhas.
select item, esperado, encontrado, case when esperado = encontrado then 'OK' else 'CONFERIR' end as situacao
  from (
    ${[
      linha('operações', totais.operacoes, 'select count(*) from public.operacoes'),
      linha('etapas', totais.etapas, 'select count(*) from public.etapas'),
      linha('histórico', totais.historico, 'select count(*) from public.operacoes_historico'),
      linha('clientes', totais.clientes, 'select count(*) from public.clientes'),
      linha(
        'assinaturas enviadas',
        totais.assinaturas,
        `select count(*) from ${nomes} n where exists (select 1 from storage.objects f where f.bucket_id = 'assinaturas' and f.name = n)`,
      ),
    ].join('\n    union all ')}
  ) t;
`
}

export function prepararRestauracao(arquivoZip, pasta) {
  if (fs.existsSync(pasta) && fs.readdirSync(pasta).length) throw new Error('A pasta de saída já existe e não está vazia. Escolha outra.')
  const backup = lerBackup(fs.readFileSync(arquivoZip))
  fs.mkdirSync(path.join(pasta, 'assinaturas'), { recursive: true })
  const escrever = (nome, conteudo) => fs.writeFileSync(path.join(pasta, nome), conteudo)
  escrever('restaurar.sql', sqlDeRestauracao(backup))
  escrever('conferir.sql', sqlDeConferencia(backup))
  escrever(
    'contas.txt',
    `Crie estas contas no projeto novo (Authentication → Add user), com senhas novas e "Auto Confirm User" marcado:\n\n${backup.dados.contas
      .map((c) => `${c.login}@controlegas.invalid   ${c.nome} (${c.papel}${c.ativo ? '' : ', inativa'})`)
      .join('\n')}\n`,
  )
  for (const [nome, bytes] of backup.assinaturas) escrever(path.join('assinaturas', nome), bytes)
  return backup.manifesto
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [zip, pasta] = process.argv.slice(2)
  if (!zip || !pasta) {
    console.error('Uso: npm run preparar-restauracao -- <backup.zip> <pasta-nova>')
    process.exit(1)
  }
  try {
    const m = prepararRestauracao(zip, pasta)
    console.log(`Backup íntegro, gerado em ${m.gerado_em}.`)
    console.log(Object.entries(m.totais).map(([k, v]) => `  ${k}: ${v}`).join('\n'))
    if (m.assinaturas_ausentes.length) console.log(`  ATENÇÃO: ${m.assinaturas_ausentes.length} assinatura(s) já não existiam no servidor.`)
    console.log(`Pasta pronta: ${path.resolve(pasta)}\nSiga docs/publicacao.md. Nunca restaure sobre o banco em uso.`)
  } catch (e) {
    console.error(`Nada foi preparado: ${e.message}`)
    process.exit(1)
  }
}
