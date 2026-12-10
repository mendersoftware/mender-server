import { rspack } from '@rspack/core';
import { ReactRefreshRspackPlugin } from '@rspack/plugin-react-refresh';
import { sentryWebpackPlugin } from '@sentry/webpack-plugin';
import ESLintPlugin from 'eslint-rspack-plugin';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import LicensePlugin from 'webpack-license-plugin';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const publicPath = '/ui/';
const pkg = require('./package.json');

export default (env, argv) => {
  const isProduction = argv.mode === 'production';
  const isDev = !isProduction;
  const isServe = Boolean(env.RSPACK_SERVE);
  const plugins = isProduction
    ? [
        new LicensePlugin({
          outputFilename: 'licenses.json',
          excludedPackageTest: packageName => packageName.startsWith('@northern.tech'),
          replenishDefaultLicenseTexts: true
        })
      ]
    : [
        new ESLintPlugin({
          extensions: ['js', 'ts', 'tsx'],
          severity: {
            error: 'warning',
            warning: 'warning'
          }
        }),
        ...(isServe ? [new ReactRefreshRspackPlugin()] : [])
      ];
  const { GIT_COMMIT_SHA, SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_URL, MOCKS } = process.env;
  const mocksEnabled = MOCKS === 'true';
  const uploadsSourcemaps = Boolean(SENTRY_URL && SENTRY_AUTH_TOKEN && isProduction);
  if (uploadsSourcemaps) {
    plugins.push(
      sentryWebpackPlugin({
        authToken: SENTRY_AUTH_TOKEN,
        org: SENTRY_ORG,
        project: 'mender-gui',
        release: { name: `mender-gui@${GIT_COMMIT_SHA}` },
        // the maps only exist for symbolication in Sentry and must not be shipped with the image
        sourcemaps: { ignore: ['./dist/vs'], assets: './dist', filesToDeleteAfterUpload: ['./dist/*.map'] },
        telemetry: false,
        url: SENTRY_URL
      })
    );
  }
  return {
    // production builds don't ship source maps; when uploading to Sentry they are generated without a
    // sourceMappingURL reference and removed again after the upload
    devtool: isDev ? 'source-map' : uploadsSourcemaps ? 'hidden-source-map' : false,
    devServer: {
      host: '0.0.0.0',
      port: 8080,
      hot: 'only',
      liveReload: false,
      server: mocksEnabled ? 'http' : 'https',
      static: [
        { directory: path.join(__dirname, 'dist'), publicPath: '/ui', serveIndex: false },
        { directory: path.join(__dirname, 'dist'), publicPath: '/', serveIndex: false },
        ...(mocksEnabled ? [{ directory: path.join(__dirname, 'node_modules/msw/lib'), publicPath: '/', serveIndex: false, watch: false }] : [])
      ],
      allowedHosts: 'all',
      historyApiFallback: {
        index: `${publicPath}index.html`,
        verbose: true,
        rewrites: [
          { from: /^\/ui\/env\.js$/, to: false },
          { from: /^\/ui\/.*$/, to: `${publicPath}index.html` }
        ]
      },
      devMiddleware: { publicPath, writeToDisk: false },
      proxy: mocksEnabled ? [] : [{ context: ['/api'], target: 'https://docker.mender.io', secure: false, changeOrigin: true }]
    },
    entry: './src/js/main.tsx',
    module: {
      rules: [
        {
          test: /\.m?[jt]sx?$/,
          exclude: [/node_modules/, /\.test\./, /__snapshots__/],
          resolve: { fullySpecified: false },
          loader: 'builtin:swc-loader',
          options: {
            env: { targets: pkg.browserslist },
            jsc: {
              parser: { syntax: 'typescript', tsx: true },
              transform: {
                react: { runtime: 'automatic', development: isDev, refresh: isServe }
              }
            }
          }
        },
        {
          test: /\.css$/,
          sideEffects: true,
          use: [
            rspack.CssExtractRspackPlugin.loader,
            {
              loader: 'css-loader',
              options: {
                sourceMap: isDev,
                url: true
              }
            },
            {
              loader: 'builtin:lightningcss-loader',
              options: { targets: pkg.browserslist }
            }
          ]
        },
        {
          test: /\.(png|jpe?g|gif|eot|ttf|woff|woff2)$/i,
          exclude: [/node_modules/, /\.test\./, /__snapshots__/],
          type: 'asset'
        },
        {
          test: /\.svg$/i,
          exclude: [/node_modules/, /\.test\./, /__snapshots__/],
          issuer: /\.[jt]sx?$/,
          use: ['@svgr/webpack']
        }
      ]
    },
    optimization: {
      // the default 'deterministic' keeps export names stable across builds, 'size' shortens them further
      mangleExports: isProduction ? 'size' : false,
      minimizer: [
        new rspack.SwcJsMinimizerRspackPlugin({
          // license notices go to [name].min.js.LICENSE.txt, everything else is dropped
          extractComments: true,
          minimizerOptions: {
            compress: { passes: 3, toplevel: true },
            mangle: { toplevel: true },
            format: { comments: false }
          }
        }),
        new rspack.LightningCssMinimizerRspackPlugin()
      ]
    },
    output: {
      // env.js, tags.json and versions.json are generated outside the build and must survive rebuilds
      clean: { keep: /(^|\/)(env\.js|tags\.json|versions\.json)$/ },
      filename: '[name].min.js',
      hashFunction: 'xxhash64',
      path: path.resolve(__dirname, 'dist'),
      publicPath,
      sourceMapFilename: '[file].map'
    },
    plugins: [
      new rspack.CopyRspackPlugin({
        patterns: [
          { from: 'node_modules/monaco-editor/min/vs/', to: 'vs' },
          ...(mocksEnabled ? [{ from: 'node_modules/msw/lib/mockServiceWorker.js', to: 'mockServiceWorker.js' }] : [])
        ]
      }),
      // json-schema-ref-parser needs buffer when parsing the openapi document
      ...(mocksEnabled ? [new rspack.ProvidePlugin({ Buffer: ['buffer', 'Buffer'], process: 'process/browser' })] : []),
      new rspack.DefinePlugin({
        ENV: JSON.stringify(argv.mode),
        __MOCKS_ENABLED__: JSON.stringify(mocksEnabled),
        XTERM_VERSION: JSON.stringify(pkg.dependencies['@xterm/xterm']),
        XTERM_FIT_VERSION: JSON.stringify(pkg.dependencies['@xterm/addon-fit']),
        XTERM_SEARCH_VERSION: JSON.stringify(pkg.dependencies['@xterm/addon-search'])
      }),
      new rspack.HtmlRspackPlugin({
        favicon: './src/favicon.svg',
        hash: true,
        template: './src/index.html'
      }),
      new rspack.CssExtractRspackPlugin({
        filename: '[name].css',
        chunkFilename: '[id].css'
      }),
      ...plugins
    ],
    resolve: {
      alias: {
        '@babel/runtime/helpers/esm': path.resolve(__dirname, 'node_modules/@babel/runtime/helpers/esm')
      },
      extensions: ['.ts', '.tsx', '.js', '.jsx'],
      // only the mocked setup needs these: openapi-backend pulls in json-schema-ref-parser,
      // which requires 'path', and @jsdevtools/ono, which imports 'util'
      fallback: {
        path: require.resolve('path-browserify'),
        util: require.resolve('util/'),
        'process/browser': require.resolve('process/browser')
      },
      tsConfig: path.resolve(__dirname, 'tsconfig.json')
    },
    watchOptions: {
      ignored: /node_modules\/(?!(@northern.tech)\/).*/
    },
    target: 'web',
    profile: true
  };
};
