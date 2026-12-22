# Bloqueio Zangs — controlo da edição TV

A política está **desativada por padrão**. O APK Android TV já carrega a interface hospedada em /tv-home; a interface nova entra em vigor após uma publicação normal da Lovable, sem reinstalar o APK compatível. A edição TV, incluindo reprodução via /assistir, consulta /api/tv/access a cada 10 segundos e ao voltar ao primeiro plano.

## Configuração segura obrigatória antes de ativar
No ambiente **exclusivamente servidor** da hospedagem que serve zangflix.lovable.app, configure:
- ZANGS_TV_PIN: o PIN de seis dígitos definido pelo proprietário.
- ZANGS_TV_SIGNING_KEY: uma chave aleatória de no mínimo 32 caracteres (recomendável gerar 32 bytes criptograficamente aleatórios e codificar em hexadecimal).

Não utilize VITE_ nem coloque esses valores em arquivos versionados, variáveis de frontend ou no APK. O repositório é público. A resposta GET /api/tv/access informa apenas o estado e se os segredos estão configurados. Confirme configured=true antes de ativar. Não habilite o serviço se a hospedagem não fornecer armazenamento de segredos no servidor.

## Operação (apenas administrador do repositório)
- "Bloqueio Zangs": altere src/server/tv-access-policy.ts para active: true **e incremente generation**. Publique a alteração. Todo cookie de autorização de gerações anteriores deixa de funcionar, inclusive os aparelhos que já tinham digitado o PIN.
- "Desativar Bloqueio Zangs": active: false, mantendo generation. Publique a alteração. A próxima ativação sempre incrementa generation.
- Nenhum endpoint público permite alterar a política. O PIN nunca é retornado nem incluído no bundle cliente.

Cada instalação recebe um identificador aleatório numa cookie HttpOnly Secure SameSite Strict e outra cookie assinada HMAC, vinculada ao identificador e à geração. Não coletamos fingerprint, endereço MAC, identificador de hardware ou IP para identificar aparelhos. Limpar cookies/dados, reinstalar, compartilhar cookies ou mudar de origem pode exigir nova autorização. A autorização tem validade de 365 dias; o novo bloqueio revoga imediatamente no servidor publicado.

A limitação de tentativas (5 por instalação e 120 globais em cinco minutos) é **por instância do servidor**, não distribuída. Para proteção forte contra tentativas distribuídas, adicionar rate limit persistente no gateway/armazenamento central antes da ativação pública. As APIs compartilhadas do site devem continuar acessíveis por navegadores comuns; portanto um APK adulterado pode imitar o navegador comum. Nenhum sistema baseado exclusivamente em um WebView e APIs web públicas dá garantia de bloqueio de hardware ou de impedir extração de fontes externas. Para impor licenciamento estrito seriam necessárias APIs autenticadas exclusivas da TV e, idealmente, atestação nativa e chaves por aparelho.

## Teste
`bun test tests/tv-access.test.ts`. Testa o estado inativo, PIN incorreto, liberação por instalação, assinatura adulterada, revogação por geração, limitação de tentativas e classificação de requisições. Faça smoke test de APK e publicação antes de habilitar o bloqueio na produção.
