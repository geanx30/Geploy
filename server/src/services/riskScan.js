// Padroes suspeitos verificados nas linhas ADICIONADAS do diff (ver REMOVED_PATTERNS para as removidas).
// Checagem por padrao (sem IA): rapida e sem custo, porem mais rasa.
const RISK_PATTERNS = [
  {
    id: 'destructive-fs',
    label: 'Comando destrutivo de arquivos/disco',
    re: /\b(rm\s+-rf|rd\s+\/s|del\s+\/[sf]|Remove-Item\s+-Recurse|format\s+[a-z]:)/i,
  },
  {
    id: 'dynamic-exec',
    label: 'Execução dinâmica de código',
    re: /\b(eval\(|new Function\(|Invoke-Expression\b|IEX\(|child_process\.(exec|execSync)\()/,
  },
  {
    id: 'remote-download-exec',
    label: 'Download e execução de código remoto',
    re: /(DownloadString|DownloadFile|Invoke-WebRequest.*\|\s*iex|curl\s[^|]*\|\s*(sh|bash)|wget\s[^|]*\|\s*(sh|bash))/i,
  },
  {
    id: 'hardcoded-secret',
    label: 'Possível segredo/credencial hardcoded',
    re: /(api[_-]?key|secret|senha|password|token)\s*[:=]\s*["'][^"'\s]{8,}["']/i,
  },
  {
    id: 'disable-tls',
    label: 'Desativação de verificação TLS/SSL',
    re: /(NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|rejectUnauthorized\s*:\s*false|verify\s*=\s*False|InsecureSkipVerify\s*:\s*true)/,
  },
  {
    id: 'env-exfiltration',
    label: 'Possível envio de variáveis de ambiente para fora',
    re: /process\.env\b/,
    contextRe: /(fetch\(|axios\.|http\.request|https\.request|requests\.(post|get)|XMLHttpRequest)/,
  },
  {
    id: 'reverse-shell',
    label: 'Possível shell reverso / conexão de rede crua',
    re: /\b(nc\s+-e|\/dev\/tcp\/|new\s+net\.Socket\(|socket\.connect\()/i,
  },
  {
    id: 'other-service-control',
    label: 'Controle de outro serviço/processo do sistema',
    re: /\b(sc\.exe\s+(stop|delete)|Stop-Service\b|taskkill\s+\/f|schtasks\s+\/create)/i,
  },
  {
    id: 'cors-wildcard',
    label: 'Nova API aberta para qualquer origem (CORS "*") — provável endpoint público novo, revisar exposição',
    re: /Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*['"]/,
  },
  {
    id: 'suspicious-exfil-endpoint',
    label: 'Envio de dados para um canal comum de exfiltração (webhook.site, ngrok, Discord/Telegram etc.)',
    re: /(webhook\.site|requestbin\.|\.ngrok(-free)?\.(app|io)|discord(app)?\.com\/api\/webhooks|api\.telegram\.org\/bot|pastebin\.com\/raw|transfer\.sh|file\.io\/)/i,
  },
  {
    id: 'persistence-mechanism',
    label: 'Mecanismo de persistência (inicialização automática / tarefa agendada escondida)',
    re: /(CurrentVersion\\+Run\b|New-ItemProperty[^\n]*\\Run\b|crontab\s+-[el]\b.*>>|\/etc\/cron\.)/i,
  },
  {
    id: 'input-capture',
    label: 'Captura de teclado/entrada (padrão de keylogger)',
    re: /\b(SetWindowsHookEx|GetAsyncKeyState|RegisterRawInputDevices|pynput\.keyboard)\b/i,
  },
];

// Verificado só em linhas REMOVIDAS: uma proteção sendo tirada é tão ou mais
// arriscada que um código suspeito sendo adicionado, mas nunca apareceria num
// scanner que só olha linhas novas.
const REMOVED_PATTERNS = [
  {
    id: 'auth-check-removed',
    label: 'Remoção de checagem de autenticação/permissão — confirme se não abriu acesso',
    re: /(@login_required|\b(requireAuth|requireAdmin|requirePasswordChanged|requireSystemApiToken|isAuthenticated|authMiddleware|checkPermission|verifyToken|verifyApiToken|permission_classes|timingSafeEqual)\b)/,
  },
];

// Arquivos sensíveis que, se versionados no git, vazam segredo mesmo sem
// nenhum padrão de código suspeito dentro deles.
const EXAMPLE_FILE_RE = /\.(example|sample|template|dist)$/i;
const SENSITIVE_FILE_RE = /(^|\/)(\.env(\.|$)|id_rsa$|id_ed25519$|.*\.(pem|key|pfx|p12)$|credentials\.json$|service-account.*\.json$)/i;

function checkLine(content, patterns = RISK_PATTERNS) {
  const hits = [];
  for (const pattern of patterns) {
    if (pattern.re.test(content) && (!pattern.contextRe || pattern.contextRe.test(content))) {
      hits.push({ patternId: pattern.id, label: pattern.label, snippet: content.trim().slice(0, 200) });
    }
  }
  return hits;
}

function checkFilePath(filePath) {
  if (!filePath || filePath === '/dev/null' || !SENSITIVE_FILE_RE.test(filePath) || EXAMPLE_FILE_RE.test(filePath)) return null;
  return {
    patternId: 'sensitive-file-tracked',
    label: 'Arquivo sensível (segredo/chave) sendo versionado no git',
    snippet: filePath,
  };
}

/**
 * Varre o texto de um `git diff` (formato unificado) procurando padroes de
 * risco nas linhas adicionadas (e, para checagem de auth, nas removidas),
 * com arquivo/linha para referencia.
 */
function scanDiff(diffText) {
  if (!diffText) return [];

  const findings = [];
  let currentFile = null;
  let oldFile = null;
  let newLineNo = null;
  // Remocoes so valem se a mesma checagem nao voltou no mesmo bloco (senao
  // qualquer edicao numa linha com requireAuth viraria alarme).
  let removed = [];
  let added = [];

  function flushHunk() {
    const balance = new Map();
    for (const hit of removed) balance.set(hit.keyword, (balance.get(hit.keyword) || 0) + 1);
    for (const keyword of added) if (balance.has(keyword)) balance.set(keyword, balance.get(keyword) - 1);
    for (const { keyword, ...finding } of removed) {
      if (balance.get(keyword) > 0) findings.push(finding);
    }
    removed = [];
    added = [];
  }

  for (const rawLine of diffText.split('\n')) {
    if (rawLine.startsWith('diff --git ')) {
      flushHunk();
      continue;
    }
    // Binario (ex.: .pfx) nao tem linhas +++ no diff, so este aviso.
    const binary = rawLine.match(/^Binary files .+ and b\/(.+) differ$/);
    if (binary) {
      const fileHit = checkFilePath(binary[1]);
      if (fileHit) findings.push({ file: binary[1], line: 1, ...fileHit });
      continue;
    }
    if (rawLine.startsWith('--- ')) {
      oldFile = rawLine.slice(4).replace(/^a\//, '').trim();
      continue;
    }
    if (rawLine.startsWith('+++ ')) {
      const newFile = rawLine.slice(4).replace(/^b\//, '').trim();
      currentFile = newFile === '/dev/null' ? oldFile : newFile;
      const fileHit = checkFilePath(newFile);
      if (fileHit) findings.push({ file: newFile, line: 1, ...fileHit });
      continue;
    }

    const hunkMatch = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      flushHunk();
      newLineNo = parseInt(hunkMatch[1], 10);
      continue;
    }

    if (rawLine.startsWith('+')) {
      const content = rawLine.slice(1);
      for (const hit of checkLine(content)) {
        findings.push({ file: currentFile, line: newLineNo, ...hit });
      }
      for (const pattern of REMOVED_PATTERNS) {
        const match = content.match(pattern.re);
        if (match) added.push(match[0]);
      }
      if (newLineNo != null) newLineNo++;
    } else if (rawLine.startsWith('-')) {
      const content = rawLine.slice(1);
      for (const hit of checkLine(content, REMOVED_PATTERNS)) {
        const pattern = REMOVED_PATTERNS.find((p) => p.id === hit.patternId);
        removed.push({ file: currentFile, line: newLineNo, ...hit, keyword: content.match(pattern.re)[0] });
      }
      // linhas removidas nao avancam o contador da nova versao
    } else if (rawLine.startsWith(' ')) {
      if (newLineNo != null) newLineNo++;
    }
  }
  flushHunk();

  return findings;
}

const fs = require('node:fs');
const path = require('node:path');

const SCAN_SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'venv', '__pycache__']);
const MAX_FILE_BYTES_TO_SCAN = 512 * 1024;
const MAX_FILES_TO_SCAN = 2000;
const MAX_FINDINGS = 200;

function isBinaryBuffer(buf) {
  return buf.subarray(0, 8000).includes(0);
}

/**
 * Varre TODOS os arquivos de texto de uma pasta (usado no deploy de um
 * sistema novo, onde nao existe "diff" — o repositorio inteiro acabou de
 * ser clonado). Mesmos padroes do scanDiff, porem linha por linha no
 * conteudo atual dos arquivos, nao em cima de um git diff.
 */
function scanTree(rootPath) {
  const findings = [];
  let filesScanned = 0;

  function walk(dir) {
    if (findings.length >= MAX_FINDINGS || filesScanned >= MAX_FILES_TO_SCAN) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (findings.length >= MAX_FINDINGS || filesScanned >= MAX_FILES_TO_SCAN) return;
      if (SCAN_SKIP_DIRS.has(entry.name)) continue;

      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;

      const relFile = path.relative(rootPath, full).split(path.sep).join('/');
      const fileHit = checkFilePath(relFile);
      if (fileHit) findings.push({ file: relFile, line: 1, ...fileHit });

      filesScanned++;
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (stat.size === 0 || stat.size > MAX_FILE_BYTES_TO_SCAN) continue;

      let buf;
      try {
        buf = fs.readFileSync(full);
      } catch {
        continue;
      }
      if (isBinaryBuffer(buf)) continue;

      const lines = buf.toString('utf8').split('\n');
      for (let i = 0; i < lines.length; i++) {
        for (const hit of checkLine(lines[i])) {
          findings.push({ file: relFile, line: i + 1, ...hit });
          if (findings.length >= MAX_FINDINGS) break;
        }
        if (findings.length >= MAX_FINDINGS) break;
      }
    }
  }

  walk(rootPath);
  return findings;
}

module.exports = { scanDiff, scanTree };
