// Acesso ao Kanboard pela extensão: o núcleo compartilhado com o transporte da extensão.

import { rpc } from "./api.js";
import { useTransport } from "../../shared/core/kanboard.js";

useTransport({ rpc });

export * from "../../shared/core/kanboard.js";
