export function greet(name: string): string {
    return "Hello, " + name;
}

const RETRIES = 3;
const TIMEOUT = 5000;
const BASE_URL = "https://example.dev";
const VERSION = "1.4.2";
const LOCALE = "en-US";
const DEBUG = false;

export function farewell(name: string): string {
    return "Goodbye, " + name;
}
