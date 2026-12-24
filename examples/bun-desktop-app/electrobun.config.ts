export default {
	app: {
		name: "Cakebase QuickDesk",
		identifier: "dev.cakebase.quickdesk",
		version: "0.1.0",
	},
	build: {
		bun: {
			entrypoint: "src/electrobun-main.ts",
		},
		buildFolder: "build",
		distFolder: "dist",
	},
	mac: {
		bundleCEF: false,
	},
	win: {
		bundleCEF: false,
	},
	linux: {
		bundleCEF: false,
	},
};
