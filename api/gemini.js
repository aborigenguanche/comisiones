
module.exports = async (req, res) => {
  // 1. Comprobar método HTTP
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");

    return res.status(405).json({
      error: "Método no permitido",
      diagnostic: "METHOD_NOT_ALLOWED"
    });
  }

  try {
    // 2. Obtener API key
    const API_KEY = process.env.GEMINI_API_KEY?.trim();

    if (!API_KEY) {
      console.error(
        "GEMINI_CONFIG_ERROR: GEMINI_API_KEY no está configurada"
      );

      return res.status(500).json({
        error: "Falta configurar GEMINI_API_KEY en Vercel",
        diagnostic: "MISSING_API_KEY"
      });
    }

    // 3. Seleccionar modelo
    // Se utiliza exactamente el valor configurado en Vercel.
    // Si no existe, se utiliza el modelo predeterminado.
    const MODEL =
      process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash";

    // 4. Diagnóstico de ejecución
    console.log("GEMINI_RUNTIME_CONFIG:", JSON.stringify({
      model: MODEL,
      envConfigured: Boolean(process.env.GEMINI_MODEL),
      vercelEnv: process.env.VERCEL_ENV || "unknown",
      deployment: process.env.VERCEL_URL || "unknown"
    }));

    // 5. Obtener y validar el cuerpo
    let body = req.body;

    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        return res.status(400).json({
          error: "El cuerpo de la petición no contiene JSON válido",
          diagnostic: "INVALID_JSON"
        });
      }
    }

    const {
      messages,
      forceJson = true
    } = body || {};

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({
        error: "No se han recibido mensajes válidos",
        diagnostic: "INVALID_MESSAGES"
      });
    }

    // 6. Extraer instrucciones del sistema
    const systemMessages = messages
      .filter(m => m && m.role === "system")
      .map(m => String(m.content || "").trim())
      .filter(Boolean);

    const systemInstruction = systemMessages.join("\n\n");

    // 7. Convertir mensajes al formato Gemini
    const conversation = messages
      .filter(m =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim() !== ""
      )
      .map(m => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }]
      }));

    if (conversation.length === 0) {
      return res.status(400).json({
        error: "No hay contenido para enviar a Gemini",
        diagnostic: "EMPTY_CONVERSATION"
      });
    }

    // 8. Unir mensajes consecutivos del mismo rol
    const contents = [];

    for (const message of conversation) {
      const previous = contents[contents.length - 1];

      if (previous && previous.role === message.role) {
        previous.parts[0].text +=
          "\n\n" + message.parts[0].text;
      } else {
        contents.push(message);
      }
    }

    // 9. Preparar configuración de generación
    const generationConfig = {
      temperature: 0.3,
      maxOutputTokens: 8192
    };

    if (forceJson) {
      generationConfig.responseMimeType = "application/json";
    }

    const payload = {
      contents,
      generationConfig
    };

    if (systemInstruction) {
      payload.systemInstruction = {
        parts: [{ text: systemInstruction }]
      };
    }

    // 10. Construir endpoint
    const endpoint =
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

    console.log("GEMINI_REQUEST_ENDPOINT:", endpoint);

    // 11. Enviar petición a Gemini
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": API_KEY
      },
      body: JSON.stringify(payload)
    });

    // 12. Leer respuesta de Google
    const responseText = await response.text();

    let data;

    try {
      data = JSON.parse(responseText);
    } catch {
      data = {
        error: {
          message: responseText || "Respuesta no válida de Google"
        }
      };
    }

    // 13. Gestionar errores de Google
    if (!response.ok) {
      const googleError = data.error || {};

      console.error("GEMINI_DIAGNOSTIC:", JSON.stringify({
        httpStatus: response.status,
        status: googleError.status || "UNKNOWN",
        message: googleError.message || "Sin mensaje de Google",
        model: MODEL,
        deployment: process.env.VERCEL_URL || "unknown"
      }));

      // Extraer tiempo de espera si Google lo proporciona
      const retryMatch = String(
        googleError.message || ""
      ).match(/retry in ([0-9.]+)s/i);

      const retryAfter = response.headers.get("retry-after");

      const retrySeconds = retryMatch
        ? Math.ceil(Number(retryMatch[1]))
        : retryAfter
          ? Math.ceil(Number(retryAfter))
          : null;

      if (retrySeconds !== null && Number.isFinite(retrySeconds)) {
        res.setHeader("Retry-After", String(retrySeconds));
      }

      return res.status(response.status).json({
        error: googleError.message || "Error al comunicarse con Gemini",
        diagnostic: googleError.status || "GEMINI_API_ERROR",
        httpStatus: response.status,
        model: MODEL,
        retryAfter: retrySeconds
      });
    }

    // 14. Extraer texto generado
    const generatedText = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("");

    if (!generatedText) {
      console.error("GEMINI_EMPTY_RESPONSE:", JSON.stringify({
        model: MODEL,
        finishReason: data.candidates?.[0]?.finishReason || "UNKNOWN",
        promptFeedback: data.promptFeedback || null
      }));

      return res.status(502).json({
        error: "Gemini no ha devuelto contenido",
        diagnostic: "EMPTY_GEMINI_RESPONSE",
        model: MODEL
      });
    }

    // 15. Respuesta compatible con el HTML actual
    return res.status(200).json({
      text: generatedText,
      diagnostic: {
        model: MODEL
      }
    });

  } catch (error) {
    // 16. Errores internos
    console.error("GEMINI_BACKEND_ERROR:", JSON.stringify({
      message: error.message,
      name: error.name
    }));

    return res.status(500).json({
      error: "Error interno en el servidor Gemini",
      diagnostic: "INTERNAL_SERVER_ERROR"
    });
  }
};
