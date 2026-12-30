/**
 * delivery.mjs — Mídia digital vs. mídia física (Desafio 3).
 * Funções puras: validação da entrega, geração de chave digital, máscara de e-mail
 * e montagem dos e-mails de confirmação (texto puro, pt-BR).
 */
import crypto from "node:crypto";

export const MSG_DELIVERY_TYPE = 'deliveryType inválido: use "digital" ou "physical".';
export const MSG_EMAIL = "deliveryEmail inválido.";
export const MSG_CONTACT_EMAIL = "contactEmail inválido.";
export const MSG_ENDERECO = "Endereço de entrega inválido: informe rua e número, bairro, cidade, estado (UF) e CEP.";

const UFS = new Set([
    "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA",
    "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
]);

const CONTROLE = /[\x00-\x1F\x7F]/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CEP_RE = /^(\d{5})-?(\d{3})$/;

/** Normaliza e valida o e-mail de entrega. Retorna a string normalizada ou null. */
function normalizarEmail(valor) {
    if (typeof valor !== "string") return null;
    const email = valor.trim().toLowerCase();
    if (email.length === 0 || email.length > 254) return null;
    if (/\s/.test(email) || CONTROLE.test(email)) return null;
    if (!EMAIL_RE.test(email)) return null;
    if (email.slice(0, email.indexOf("@")).length > 64) return null;
    return email;
}

/**
 * Normaliza um campo de texto do endereço: rejeita controle, aplica trim e colapsa
 * espaços repetidos. Retorna a string ou null se não for string/tiver controle.
 */
function normalizarTexto(valor) {
    if (typeof valor !== "string" || CONTROLE.test(valor)) return null;
    return valor.trim().replace(/\s+/g, " ");
}

function normalizarEndereco(addr) {
    if (!addr || typeof addr !== "object" || Array.isArray(addr)) return null;

    const street = normalizarTexto(addr.street);
    const neighborhood = normalizarTexto(addr.neighborhood);
    const city = normalizarTexto(addr.city);
    const stateBruto = normalizarTexto(addr.state);
    const zipBruto = normalizarTexto(addr.zipCode);
    // Complemento é opcional: ausente/nulo vira "".
    const complement = addr.complement === undefined || addr.complement === null
        ? ""
        : normalizarTexto(addr.complement);

    // Nome do destinatário: opcional (o checkout do site não envia; o agente de compras envia).
    const temDestinatario = addr.recipientName !== undefined && addr.recipientName !== null;
    const recipientName = temDestinatario ? normalizarTexto(addr.recipientName) : "";

    if (street === null || neighborhood === null || city === null || stateBruto === null
        || zipBruto === null || complement === null || recipientName === null) return null;
    if (temDestinatario && (recipientName.length < 2 || recipientName.length > 80)) return null;
    if (street.length < 3 || street.length > 120) return null;
    if (complement.length > 60) return null;
    if (neighborhood.length < 2 || neighborhood.length > 80) return null;
    if (city.length < 2 || city.length > 80) return null;

    const state = stateBruto.toUpperCase();
    if (!UFS.has(state)) return null;

    const cep = CEP_RE.exec(zipBruto);
    if (!cep) return null;

    // Whitelist: só estes 6 campos (mais o destinatário, quando informado) são gravados.
    return {
        street, complement, neighborhood, city, state, zipCode: `${cep[1]}-${cep[2]}`,
        ...(temDestinatario ? { recipientName } : {}),
    };
}

/**
 * Valida o tipo de entrega do pedido.
 * @returns {{ok:true, entrega:object} | {ok:false, message:string}}
 */
export function validarEntrega(body) {
    const tipo = body?.deliveryType;
    if (tipo === "digital") {
        const deliveryEmail = normalizarEmail(body.deliveryEmail);
        if (!deliveryEmail) return { ok: false, message: MSG_EMAIL };
        return { ok: true, entrega: { deliveryType: "digital", deliveryEmail } };
    }
    if (tipo === "physical") {
        const shippingAddress = normalizarEndereco(body.shippingAddress);
        if (!shippingAddress) return { ok: false, message: MSG_ENDERECO };
        // deliveryEmail continua exclusivo do digital (ignorado aqui). contactEmail é opcional
        // (agente de compras): sem ele, a confirmação vai para o e-mail da conta (JWT).
        if (body.contactEmail === undefined || body.contactEmail === null) {
            return { ok: true, entrega: { deliveryType: "physical", shippingAddress } };
        }
        const contactEmail = normalizarEmail(body.contactEmail);
        if (!contactEmail) return { ok: false, message: MSG_CONTACT_EMAIL };
        return { ok: true, entrega: { deliveryType: "physical", shippingAddress, contactEmail } };
    }
    return { ok: false, message: MSG_DELIVERY_TYPE };
}

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/** Gera uma chave de mídia digital no formato XXXX-XXXX-XXXX ([A-Z0-9]) com CSPRNG. */
export function gerarChaveMidiaDigital() {
    const bloco = () => Array.from({ length: 4 }, () => ALFABETO[crypto.randomInt(ALFABETO.length)]).join("");
    return `${bloco()}-${bloco()}-${bloco()}`;
}

/** Ex.: "aventureiro@calabouco.com" -> "a***@calabouco.com". */
export function mascararEmail(email) {
    if (typeof email !== "string") return "***";
    const arroba = email.lastIndexOf("@");
    if (arroba < 1) return "***";
    return `${email[0]}***${email.slice(arroba)}`;
}

/** Uma linha legível. Com `redigir`, só cidade/UF aparecem. */
export function formatarEndereco(addr, { redigir = false } = {}) {
    if (!addr) return "";
    if (redigir) return `[endereço omitido] - ${addr.city}/${addr.state}`;
    const rua = addr.complement ? `${addr.street} - ${addr.complement}` : addr.street;
    return `${rua}, ${addr.neighborhood}, ${addr.city}/${addr.state}, CEP ${addr.zipCode}`;
}

const formatarReais = (valor) => {
    const [inteiro, centavos] = (Number(valor) || 0).toFixed(2).split(".");
    return `R$ ${inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${centavos}`;
};

const numeroPedido = (pedido) => String(pedido?.orderId ?? "").slice(0, 8).toUpperCase();

function linhasItens(pedido) {
    return (pedido.itens || []).map((it) => `- ${Math.max(1, Number(it.quantidade) || 1)}x ${it.nome}`);
}

export function montarEmailDigital(pedido, chaves = []) {
    const numero = numeroPedido(pedido);
    const linhasChaves = chaves.length > 0
        ? chaves.map((c) => `- ${c.item}: ${c.chaveAtivacao}`)
        : ["(nenhuma chave gerada)"];
    const text = [
        "Olá! Obrigado pela sua compra no Calabouço do Pix.",
        "",
        `Pedido #${numero}`,
        "Itens:",
        ...linhasItens(pedido),
        `Total: ${formatarReais(pedido.totalFinal)}`,
        "",
        "Suas chaves de ativação:",
        ...linhasChaves,
        "",
        "Resgate cada chave na plataforma do jogo. Boa jogatina!",
    ].join("\n");
    return { to: pedido.deliveryEmail, subject: `Suas chaves do pedido #${numero} - Calabouço do Pix`, text };
}

export function montarEmailFisico(pedido, { redigirEndereco = false } = {}) {
    if (!pedido?.shippingAddress || typeof pedido.shippingAddress !== "object") {
        throw new TypeError("Pedido físico sem shippingAddress.");
    }
    const numero = numeroPedido(pedido);
    const endereco = formatarEndereco(pedido.shippingAddress, { redigir: redigirEndereco });
    const text = [
        "Olá! Obrigado pela sua compra no Calabouço do Pix.",
        "",
        `Pedido #${numero}`,
        "Itens:",
        ...linhasItens(pedido),
        `Total: ${formatarReais(pedido.totalFinal)}`,
        "",
        `Seus produtos serão enviados para o endereço: ${endereco}`,
        ...(pedido.shippingAddress.recipientName && !redigirEndereco
            ? [`Destinatário: ${pedido.shippingAddress.recipientName}`]
            : []),
        "",
        "Avisaremos quando o pedido sair para entrega.",
    ].join("\n");
    // contactEmail é opcional (informado no chat do agente); sem ele, o e-mail da conta.
    return { to: pedido.contactEmail || pedido.userEmail, subject: `Pedido #${numero} confirmado - Calabouço do Pix`, text };
}
