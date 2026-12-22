# Bloqueio Zangs — autorização de instalações de TV

A interface de segurança é hospedada na rota TV. O APK Android TV 2.9.3 já carrega a interface hospedada de /tv-home. O painel de vidro translúcido usa uma superfície ambiente própria (não expõe dados do catálogo enquanto bloqueado), indicadores mascarados redondos, teclado D-pad e validação automática ao digitar os seis números. Somente após confirmação do servidor aparece a animação verde de abertura.

## Configuração obrigatória do ambiente
Configure no ambiente **exclusivamente servidor** da hospedagem que serve zangflix.lovable.app:
- ZANGS_TV_PIN: PIN de seis dígitos definido pelo proprietário.
- ZANGS_TV_SIGNING_KEY: chave aleatória de no mínimo 32 caracteres; preferencialmente 32 bytes criptograficamente aleatórios codificados em hexadecimal.

Não use VITE_, nem inclua os valores em arquivos versionados, variáveis de frontend ou no APK. O repositório é público. GET /api/tv/access retorna somente o estado, configured e firstInstallationRequired. A verificação inicial obrigatória inicia automaticamente quando ambos os segredos forem encontrados pelo servidor. Enquanto não estiverem configurados, a política preparada não interrompe os espectadores atuais.

## Operação
- Toda instalação sem autorização válida precisa do PIN para assistir, após configurar os segredos.
- "Bloqueio Zangs": mantenha requireFirstInstallation=true; se desejar, altere active para true, **sem alterar generation**, e publique. Instalações previamente aprovadas continuam liberadas.
- generation é uma versão criptográfica de emergência; não altere no bloqueio normal. Só incrementar com autorização explícita de revogação de todos os aparelhos.
- Nenhum endpoint público altera a política. Não troque a chave de assinatura sem entender que isso invalida autorizações.
- O servidor consulta o estado a cada 10 segundos e ao retornar ao primeiro plano. Com rede indisponível não é possível verificar o acesso.

## Identidade da instalação
Uma identidade aleatória por instalação é guardada em cookie HttpOnly, Secure, SameSite Strict. Não usamos MAC, IP ou identificadores de hardware. O Android TV já usa android:allowBackup="false"; desinstalar ou limpar os dados do WebView normalmente remove as cookies. A reinstalação recebe outro identificador e o servidor exige novo PIN. Um token de outra instalação não valida. Alguns wrappers de TV que compartilham armazenamento com o navegador podem manter cookies fora do app; nesses ambientes, a limpeza do armazenamento também poderá ser necessária. Não há garantia antifraude absoluta contra um dispositivo comprometido ou clonagem de todo o armazenamento privado.

Autorizações assinadas por HMAC são vinculadas ao identificador, chave e versão criptográfica. Têm 365 dias de validade, renovada no uso habitual quando faltar menos de 90 dias. Uma instalação sem uso por mais de um ano pode pedir novo código. É possível usar autenticação contínua sem guardar PIN no aparelho.

A limitação de tentativas (5 por instalação e 120 globais em cinco minutos) é por instância, não distribuída. Para proteção forte contra tentativas distribuídas, utilizar rate limit persistente no gateway antes da ativação pública. As APIs compartilhadas com o site continuam acessíveis por navegadores comuns, e um APK adulterado pode imitar o navegador. Licenciamento estrito requer APIs exclusivas autenticadas e, idealmente, atestação nativa/chaves por instalação. O servidor rejeita acessos TV reconhecidos sem token válido.

## Testes
`bun test tests/tv-access.test.ts`. Verifica estado inativo sem configuração, instalação inicial obrigatória, liberação individual, preservação ao reativar bloqueio, reinstalação sem cookies, assinatura inválida, renovação e rate limit. Faça smoke test nas TVs físicas e de publicação antes de ativar em produção.
