import axios from "axios";

// Notifies the backend that a device is no longer usable.
// Payload is unchanged from the original implementation.
export const sendDisconnectWebhook = async ({ apikey, phone, name }) => {
  const url = process.env.DISCONNECT_WEBHOOK;
  if (!url) return;

  try {
    await axios.post(
      url,
      {
        apikey,
        status: "Disconnected",
        device_num: phone || "Unknown",
        device_name: name || "Device",
      },
      { timeout: 10000 }
    );
    console.log(`[webhook] Disconnect sent for ${apikey}`);
  } catch (error) {
    console.log(`[webhook] Disconnect webhook failed for ${apikey}: ${error.message || "Error on webhook url"}`);
  }
};
