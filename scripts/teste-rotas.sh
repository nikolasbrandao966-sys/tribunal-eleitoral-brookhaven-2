#!/usr/bin/env bash
# Teste rápido das rotas com Postgres. Uso: bash scripts/teste-rotas.sh [porta]
set -u
PORTA="${1:-3100}"
BASE="http://127.0.0.1:${PORTA}"
COOKIE="/tmp/teb2-cookie.txt"
rm -f "$COOKIE"
falhas=0

checar() {
  local nome="$1" esperado="$2" obtido="$3"
  if [ "$esperado" = "$obtido" ]; then
    echo "ok   $nome ($obtido)"
  else
    echo "FALHA $nome: esperado $esperado, obtido $obtido"
    falhas=$((falhas + 1))
  fi
}

codigo() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

tem_texto() {
  local nome="$1" padrao="$2" url="$3" cookie="${4:-}"
  if curl -s ${cookie:+-b "$cookie"} "$url" | grep -q "$padrao"; then
    echo "ok   $nome"
  else
    echo "FALHA $nome: texto esperado nao encontrado"
    falhas=$((falhas + 1))
  fi
}

checar "home" 200 "$(codigo "$BASE/")"
tem_texto "home tem candidato" "Flavio Bolsonaro" "$BASE/"
tem_texto "home tem percentual" "47,03" "$BASE/"
checar "css" 200 "$(codigo "$BASE/css/estilo.css")"
checar "logo" 200 "$(codigo "$BASE/logo.svg")"
checar "404" 404 "$(codigo "$BASE/nao-existe")"
checar "admin sem sessao redireciona" 302 "$(codigo "$BASE/admin")"

checar "login pagina" 200 "$(codigo "$BASE/admin/login")"
checar "login senha errada" 401 "$(codigo -X POST -d 'usuario=admin&senha=errada' "$BASE/admin/login")"
checar "login certo" 302 "$(codigo -c "$COOKIE" -X POST -d 'usuario=admin&senha=senhateste' "$BASE/admin/login")"
checar "painel" 200 "$(codigo -b "$COOKIE" "$BASE/admin")"
checar "tela votacao" 200 "$(codigo -b "$COOKIE" "$BASE/admin/votacao")"
checar "tela candidatos" 200 "$(codigo -b "$COOKIE" "$BASE/admin/candidatos")"

checar "somar votos" 302 "$(codigo -b "$COOKIE" -X POST -d 'acao=somar&somar=1000' "$BASE/admin/votacao/candidato/1")"
tem_texto "voto somado na home" "56.105.503" "$BASE/"

checar "criar cargo" 302 "$(codigo -b "$COOKIE" -X POST -d 'name=Teste Cargo&seats=2' "$BASE/admin/cargos")"
tem_texto "cargo aparece" "Teste Cargo" "$BASE/admin/cargos" "$COOKIE"
checar "cargo duplicado bloqueado" 400 "$(codigo -b "$COOKIE" -X POST -d 'name=Teste Cargo&seats=2' "$BASE/admin/cargos")"

# Imagem minima so para testar o envio de arquivo.
printf '\x89PNG\r\n\x1a\n' > /tmp/foto.png
checar "criar candidato com foto" 302 "$(codigo -b "$COOKIE" -F 'election_id=1' -F 'position_id=1' -F 'region_id=1' -F 'name=Candidato Teste' -F 'number=99' -F 'party=Partido Teste' -F 'party_acronym=PT9' -F 'turn=1' -F 'active=on' -F 'foto=@/tmp/foto.png;type=image/png' "$BASE/admin/candidatos")"
tem_texto "foto no banco" "data:image/png;base64" "$BASE/admin/candidatos" "$COOKIE"

checar "validacao candidato" 400 "$(codigo -b "$COOKIE" -X POST -d 'name=X' "$BASE/admin/candidatos")"
checar "logout" 302 "$(codigo -b "$COOKIE" -c "$COOKIE" -X POST "$BASE/admin/logout")"
checar "painel apos logout" 302 "$(codigo -b "$COOKIE" "$BASE/admin")"

echo
if [ "$falhas" -eq 0 ]; then echo "TODOS OS TESTES PASSARAM"; else echo "$falhas FALHA(S)"; fi
exit "$falhas"
