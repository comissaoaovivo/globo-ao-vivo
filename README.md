# Globo ao Vivo

Painel com um globo 3D que mostra, ao vivo, cada clique em **Comprar** no seu site, de onde a pessoa veio e a comissão possível. Avisa no celular.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/comissaoaovivo/globo-ao-vivo)

## Instalar (sem terminal, uns 5 minutos)

1. Clique no botão **Deploy to Cloudflare** acima e entre (ou crie) sua conta grátis da Cloudflare.
2. Na tela de instalação, crie a **SENHA_PAINEL** (a senha do seu painel) e clique em **Create and deploy**.
3. Espere terminar e abra o endereço que aparece (termina em `.workers.dev`). Entre com a sua senha.
4. No seu site, antes de `</body>`, cole (troque pelo endereço do seu painel):

   ```html
   <script src="https://SEU-PAINEL.workers.dev/botao.js" data-seletor="a[href*='mercadolivre'], a[href*='meli.la']" defer></script>
   ```

5. No celular, abra o painel, toque em **🔔** e siga o passo a passo para receber os avisos.

## Venda confirmada (nível 2)

No painel, abra **Histórico > Vendas confirmadas automáticas**, escolha a plataforma (Hotmart, Kiwify, Eduzz, Shopify, WooCommerce, Nuvemshop, Mercado Pago, Stripe, Mercado Livre ou outra) e cole o endereço mostrado lá no webhook da plataforma. Cada venda paga acende em verde no globo; reembolso e chargeback tiram a venda.

## Bônus

- Temas do globo (real, noite, dia e neon), cor e logo da sua marca: **Histórico > Ajustes**.
- Pacote com 5 sons para clique e venda: **Histórico > Ajustes > Sons deste aparelho**.
- Modelo de página de produto com o botão pronto: `/modelo/produto.html` no endereço do seu painel.

O banco de dados, as chaves dos avisos e o resto são criados sozinhos. Nada sobre o cliente é guardado: só o produto, o valor, a cidade aproximada e de onde veio.

Clique em Comprar **não é venda**: o painel mostra a comissão *possível*. A comissão real vem do relatório de afiliado, que você importa em **Histórico → Comissão real**.
