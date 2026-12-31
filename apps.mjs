// The AI apps that may connect to a library. An app is recognised only by its callback address,
// never by the name it registers with, because a client can claim any name.
// To add another app, add its entry here with its exact callback, and give it a page.
export const chatgpt = {
  id: 'chatgpt', name: 'ChatGPT', company: 'OpenAI', host: 'chatgpt.com',
  // Whether the app can receive new reels as MCP Events. This is how Dot gets them.
  events: true,
  callback: uri => typeof uri === 'string' && /^https:\/\/chatgpt\.com\/(?:connector_platform_oauth_redirect|connector\/oauth\/[\w-]+)$/.test(uri)
}
export const apps = [chatgpt]
export const appFor = uri => apps.find(app => app.callback(uri))
