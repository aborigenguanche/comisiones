
module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Método no permitido"
    });
  }

  try {
    const API_KEY = process.env.GEMINI_API_KEY;

    if (!API_KEY) {
      return res.status(500).json({
        error: "Falta configurar GEMINI_API_KEY en Vercel"
      });
    }

    const { messages, forceJson } = req.body || {};

    if (!Array.isArray(messages)) {
      return res.status(400).json({
        error: "Mensajes no válidos"
      });
    }

    const systemMessage = messages.find(
      m => m.role === "system"
    );

    const contents = messages
      .filter(m => m.role !== "system")
      .map(m => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: String(m.content || "") }]
      }));

    const payload = {
      contents,
      ...(systemMessage ? {
        systemInstruction: {
          parts: [{ text: systemMessage.content }]
        }
      } : {}),
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 8192,
        ...(forceJson ? {
          responseMimeType: "application/json"
        } : {})
      }
    };

    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": API_KEY
        },
        body: JSON.stringify(payload)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini error:", response.status, data);

      return res.status(response.status).json({
        error: data.error?.message || "Error de Gemini"
      });
    }

    const text = data.candidates?.[0]?.content?.parts
      ?.map(p => p.text || "")
      .join("");

    if (!text) {
      return res.status(502).json({
        error: "Gemini no devolvió contenido"
      });
    }

    return res.status(200).json({ text });

  } catch (error) {
    console.error("Backend error:", error);

    return res.status(500).json({
      error: error.message || "Error interno"
    });
  }
};
