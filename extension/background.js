// Address bar: type "phc", space/tab, then the serial number and Enter.
const PHC_URL = "https://phc.bang-olufsen.com/product/";

chrome.omnibox.setDefaultSuggestion({ description: "Open PHC product page for serial number" });

chrome.omnibox.onInputEntered.addListener((text, disposition) => {
  const sn = text.replace(/\D/g, "");
  if (!/^\d{8}$/.test(sn)) return;
  const url = PHC_URL + sn;
  if (disposition === "currentTab") chrome.tabs.update({ url });
  else chrome.tabs.create({ url, active: disposition !== "newBackgroundTab" });
});
