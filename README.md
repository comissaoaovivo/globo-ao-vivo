# Sala de controle · Comissão ao Vivo

A sua Sala de controle de vendas: um globo 3D que mostra, ao vivo, cada clique em **Comprar** no seu site (comissão possível, em dourado) e cada venda confirmada (em verde, com som), com metas do dia e do mês, países, moedas convertidas para real e avisos no celular. Só você vê.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/comissaoaovivo/globo-ao-vivo)

## Instalar (sem terminal, uns 5 minutos)

1. Clique no botão **Deploy to Cloudflare** acima e entre (ou crie) sua conta grátis da Cloudflare.
2. Na tela de instalação, crie a **SENHA_PAINEL** (a senha da sua Sala) e clique em **Create and deploy**.
3. Espere terminar e abra o endereço que aparece (termina em `.workers.dev`). Entre com a sua senha: a Sala de controle abre.
4. No seu site, antes de `</body>`, cole (troque pelo endereço da sua Sala):

   ```html
   <script src="https://SEU-ENDERECO.workers.dev/botao.js" defer></script>
   ```

   e marque o botão de compra com `data-globo` (o curso mostra como fazer em cada tipo de site).
5. No celular, abra a Sala, toque em **⚙ Ajustes**, depois em **🔔**, e siga o passo a passo para receber os avisos.

## Venda confirmada (nível 2)

- **Vendedor, produtor e loja própria:** em **⚙ Ajustes > Vendas automáticas**, escolha a plataforma (Hotmart, Kiwify, Eduzz, Shopify, WooCommerce, Nuvemshop, Mercado Pago, Stripe, Mercado Livre ou outra) e cole o endereço mostrado lá no webhook da plataforma. Cada venda paga acende em verde; reembolso e chargeback tiram a venda.
- **Afiliado:** em **⚙ Ajustes > Importar vendas**, envie o relatório de comissão da plataforma. A Sala mostra a comissão confirmada, a situação de cada uma (pendente, aprovada, paga) e a previsão de pagamento.

## Bônus

- Pacote com 5 sons para o clique e a venda: **⚙ Ajustes > Sons deste aparelho**.
- Modelo de página de produto com o botão pronto: `/modelo/produto.html` no endereço da sua Sala.

O banco de dados, as chaves dos avisos e o resto são criados sozinhos. Nada sobre o cliente é guardado: só o produto, o valor, a cidade aproximada e de onde veio.

Clique em Comprar **não é venda**: a Sala mostra a comissão *possível* em dourado. A comissão confirmada vem da plataforma (venda automática) ou do relatório de afiliado.
