# ZANG FLIX — instalação por sistema de TV

## TCL com Google TV / Android TV

- O APK exclusivo para Android TV (identificador com.zangflix.tv) está no release https://github.com/killersfromsagres/your-daily-oi/releases/tag/tv-latest, no arquivo `ZANG-FLIX-TV.apk`.
- Baixe do repositório, transfira à TV via USB ou ferramenta de transferência e autorize a instalação de apps externos para o gerenciador de arquivos escolhido.
- Abra o app pelo menu de aplicativos. O novo APK TV é uma variante Gradle independente do app móvel e inicia em /tv-home, com foco destacado e busca selecionável por controle.
- Esse APK é uma distribuição assinada com chave de depuração em CI, não publicada na Play Store. Uma assinatura estável de release será necessária para atualizações oficiais.
- TCL Roku TV é diferente: não instala APK Android e exige outro aplicativo Roku, desenvolvido e publicado separadamente.

Referências oficiais: https://support.tcl.com/en_US/how-to-download-apps-and-games-on-your-tcl-android-tv e https://developer.roku.com/develop/getting-started/setup-guide.

## LG webOS TV: pacote IPK para desenvolvedor

- `tv/lg-webos/appinfo.json` e `index.html` fornecem aplicativo **hosted webOS**, modelo oficialmente suportado pela LG. Abre https://zangflix.lovable.app/tv-home?zf-tv-app=webos com a interface dedicada.
- `.github/workflows/webos-package.yml` gera `ZANG-FLIX-webOS.ipk` usando o CLI oficial LG e o publica na tag https://github.com/killersfromsagres/your-daily-oi/releases/tag/webos-latest.
- Para instalar em TV real, ative o aplicativo Developer Mode da LG e conecte TV e computador na mesma rede.
- Instale o CLI `npm install -g @webos-tools/cli`. Configure o aparelho com `ares-setup-device`, siga a autenticação descrita na documentação LG, baixe o IPK e rode `ares-install -d <tv-configurada> ZANG-FLIX-webOS.ipk`.
- Inicie com `ares-launch -d <tv-configurada> com.zangflix.tv`. Para distribuição ao público é necessário passar pelo LG Seller Lounge.
- Um clique no navegador da LG **não instala** um arquivo IPK. O Developer Mode e o PC são necessários para esta versão de testes.

Fontes LG: https://webostv.developer.lge.com/develop/getting-started/web-app-types e https://webostv.developer.lge.com/develop/getting-started/build-your-first-web-app.

## Samsung Tizen TV: projeto de desenvolvimento, ainda sem WGT distribuível

- Samsung não executa APK Android. Instalação por Tizen Studio exige pacote WGT, certificado Samsung e modo desenvolvedor habilitado na TV.
- `tv/samsung-tizen/` é um esqueleto **para desenvolvimento**, com `config.xml` de perfil TV e tela inicial local. Não é um aplicativo de TV aprovado para publicação.
- Importe o projeto pelo Tizen Studio, copie `public/favicon.png` para `tv/samsung-tizen/icon.png`, gere ID e certificados apropriados no Tizen Studio e teste em uma TV real.
- A Samsung restringe aplicações hospedadas/redirecionadas para a loja; criar um WGT distribuível exigirá empacotar interface e recursos locais, validar controle remoto, player e direitos de mídia e enviar à Samsung Apps TV Seller Office.
- Para acesso imediato, em modelos com navegador, abra https://zangflix.lovable.app/tv-home e utilize as setas/OK/Voltar conforme o navegador.

Fontes Samsung: https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/tv-device.html e https://developer.samsung.com/smarttv/develop/faq/hosted-applications.html.

## Botão Baixar app

- No navegador web desktop ou móvel aparece uma ação discreta no topo; em iPhone orienta Adicionar à Tela de Início.
- Dentro do APK Android/Android TV e PWA standalone, o botão é automaticamente ocultado.
- Dentro do shell webOS, o marcador de sessão `zf-tv-app=webos` faz ocultação equivalente.
- Um navegador não tem API confiável para determinar que outro APK já está instalado no mesmo aparelho. Assim, o botão some **dentro do app**, não necessariamente de uma aba Chrome independente depois de instalar.
- Para garantir disponibilidade dos vídeos em lojas de TV, são necessários fontes autorizadas, DRM e direitos de distribuição adequados, além da compatibilidade de codecs com o modelo da TV.


## Arquitetura TV 2.0 e limites

- A rota /tv-home utiliza uma tela própria, sem carregar o catálogo integral do desktop.
- /api/catalogo?tv=1 entrega somente metadados essenciais de até 24 títulos por categoria.
- A busca utiliza /api/catalogo?q=...&suggest=1, com sugestões limitadas e cancelamento ao digitar.
- O CSS utiliza foco de alto contraste para cada cartão, botão e sugestão, sem backdrop-filter na interface TV.
- Samsung Tizen e LG webOS permanecem empacotamentos de desenvolvimento sujeitos a assinatura, testes em hardware e aprovação das lojas.
- TCL Roku OS não executa APK Android e requer outro aplicativo SceneGraph/BrightScript; não disponibilizar um instalador Roku inexistente.
- Os APKs de CI são assinados com chave debug. Distribuição e atualizações permanentes exigem uma assinatura de release estável.
- Compatibilidade de vídeo e DRM deve ser validada em dispositivos reais; este projeto não garante reprodução de toda fonte.


## Atualização automática da interface hospedada

- O APK é um shell: a interface, catálogo, correções de layout e recursos web vêm diretamente de `zangflix.lovable.app`. Publique no Lovable normalmente; não é necessário gerar outro APK para mudanças web.
- Cada build recebe automaticamente um identificador distinto, servido por `/api/tv/build` e pelo HTML publicado. A TV consulta esse identificador ao entrar no catálogo, ao voltar ao primeiro plano e aproximadamente a cada 60 segundos enquanto o catálogo está aberto.
- A nova versão só é aplicada depois de confirmar que o HTML publicado corresponde ao identificador e que o catálogo está ocioso. Busca, diálogos e reprodução de filmes, séries e canais não são interrompidos; a atualização é retomada no catálogo. Se a rede falhar, o app permanece na versão atual, sem alertas de publicação.
- O APK 2.9.3 elimina a checagem obsoleta e mantém o marcador de compatibilidade `2.9.1` para instalações antigas. A primeira publicação deste mecanismo pode exigir fechar e reabrir o aplicativo já instalado uma vez para carregar o atualizador. Histórico, preferências e favoritos não são apagados.
- Mudanças no código Android nativo (permissões, WebView, ícone ou integração com o sistema) não são atualizações web: elas ainda precisam de um APK assinado de forma compatível. A atualização automática descrita aqui não instala arquivos APK.

- O APK 2.9.3 acrescenta uma proteção nativa para manter o vídeo visível e impedir que filtros/canvas cubram a imagem do player VOD. A interface web publicada é responsável por desabilitar o processamento de imagem por GPU na TV, verificar quadros decodificados e selecionar fontes dubladas rapidamente. Publique o código no Lovable para liberar essas melhorias hospedadas.
