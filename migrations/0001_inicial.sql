-- Globo ao Vivo: um registro por clique em Comprar (nível 1) ou venda confirmada (nível 2).
-- Não guarda nome, e-mail, telefone nem endereço do cliente.
CREATE TABLE IF NOT EXISTS eventos (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  ts      INTEGER NOT NULL,          -- horário (milissegundos)
  tipo    TEXT    NOT NULL,          -- 'clique' ou 'venda'
  produto TEXT,
  valor   REAL,
  cidade  TEXT,
  uf      TEXT,                      -- código do estado (ex.: PR)
  estado  TEXT,
  pais    TEXT,                      -- código do país (ex.: BR)
  lat     REAL,
  lon     REAL,
  site    TEXT,
  chave   TEXT,                      -- resumo anônimo para não contar o mesmo clique duas vezes
  origem  TEXT,                      -- de onde a pessoa veio: instagram, tiktok, whatsapp, google...
  campanha TEXT,                     -- qual post/link (utm_campaign), se houver
  categoria TEXT                     -- categoria do produto no site
);
CREATE INDEX IF NOT EXISTS idx_eventos_ts ON eventos (ts);
CREATE INDEX IF NOT EXISTS idx_eventos_chave ON eventos (chave, ts);

-- Aparelhos que recebem notificação (push) de cada clique. Só endereços técnicos do navegador.
CREATE TABLE IF NOT EXISTS inscricoes (
  endpoint TEXT PRIMARY KEY,
  p256dh   TEXT NOT NULL,
  auth     TEXT NOT NULL,
  criado   INTEGER NOT NULL
);

-- Ajustes do painel (ex.: comissao = porcentagem de comissão do afiliado).
CREATE TABLE IF NOT EXISTS ajustes (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);

-- Visitas às páginas de produto (para "vistos × clicados"), vendas importadas e links de afiliado vigiados.
CREATE TABLE IF NOT EXISTS visitas (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  ts      INTEGER NOT NULL,
  produto TEXT,
  origem  TEXT,
  site    TEXT,
  chave   TEXT
);
CREATE INDEX IF NOT EXISTS visitas_ts ON visitas (ts);
CREATE INDEX IF NOT EXISTS visitas_chave ON visitas (chave, ts);
CREATE TABLE IF NOT EXISTS vendas (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  ts       INTEGER NOT NULL,
  produto  TEXT,
  comissao REAL,
  valor    REAL,
  chave    TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS vendas_ts ON vendas (ts);
CREATE TABLE IF NOT EXISTS links (
  link       TEXT PRIMARY KEY,
  produto    TEXT,
  status     TEXT,       -- ok, quebrado, nao_conferido
  codigo     INTEGER,
  verificado INTEGER
);

-- Foto de cada produto (o botão manda; a sala de controle mostra). O servidor também cria esta tabela sozinho.
CREATE TABLE IF NOT EXISTS fotos (produto TEXT PRIMARY KEY, url TEXT NOT NULL, ts INTEGER NOT NULL);
