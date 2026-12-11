using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using OpgaverAPI.Context;
using OpgaverAPI.Documentation;
using OpgaverAPI.Middleware;
using OpgaverAPI.Telemetry;
using OpgaverAPI.Services;
using MongoDB.Driver;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.ApplicationParts;
using Microsoft.AspNetCore.Mvc.Controllers;
using OpgaverAPI.Controllers;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.IdentityModel.Tokens;
using System.Text;
using Microsoft.OpenApi.Models;
using System.Reflection;
using System.Security.Claims;
using System.Threading.RateLimiting;

namespace OpgaverAPI
{
    public class Program
    {
        public static async Task Main(string[] args)
        {
            var builder = WebApplication.CreateBuilder(args);
            builder.Services.AddTeachingTelemetry(builder.Configuration);
            builder.Services.AddSingleton<IEndpointStatsService, EndpointStatsService>();
            builder.Services.AddHostedService<EndpointStatsFlushHostedService>();
            AddMotorregisterRateLimit(builder.Services);
            if (builder.Configuration.GetValue<bool>("MotorregisterOnly"))
            {
                var mvc = builder.Services.AddControllers().AddNewtonsoftJson();
                mvc.ConfigureApplicationPartManager(parts => parts.FeatureProviders.Add(new MotorregisterControllers()));
                AddMercantecBearer(builder.Services.AddAuthentication(), builder.Configuration);
                var motorregister = builder.Build();
                motorregister.UseRouting();
                motorregister.UseMiddleware<TeachingRequestMiddleware>();
                motorregister.UseMiddleware<EndpointStatsMiddleware>();
                motorregister.UseAuthentication();
                motorregister.UseRateLimiter();
                motorregister.UseAuthorization();
                motorregister.MapControllers();
                await motorregister.RunAsync();
                return;
            }

            var MyAllowSpecificOrigins = "_myAllowSpecificOrigins";
            builder.Services.AddLoggingDashboard(builder.Configuration);

            builder.Services.AddCors(options =>
            {
                options.AddPolicy(
                    name: MyAllowSpecificOrigins,
                    policy =>
                    {
                        policy.WithOrigins("*").AllowAnyMethod().AllowAnyHeader();
                    }
                );
            });

            builder.Services.Configure<ForwardedHeadersOptions>(options =>
            {
                options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
                options.KnownNetworks.Clear();
                options.KnownProxies.Clear();
            });

            IConfiguration Configuration = builder.Configuration;

            string? connectionString = Configuration.GetConnectionString("DefaultConnection")
                                      ?? Environment.GetEnvironmentVariable("DefaultConnection");

            builder.Services.AddDbContext<AppDBContext>(options =>
                options.UseNpgsql(connectionString)
                    .ConfigureWarnings(w => w.Ignore(RelationalEventId.PendingModelChangesWarning)));
            builder.Services.AddControllers()
                .AddNewtonsoftJson();
            builder.Services.AddEndpointsApiExplorer();
            builder.Services.AddSwaggerGen(c =>
            {
                c.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
                {
                    Description = "OpgaverAPI’s ældre JWT til spil og brugeradministration.",
                    Type = SecuritySchemeType.Http,
                    Scheme = "bearer",
                    BearerFormat = "JWT"
                });
                c.AddSecurityDefinition("Mercantec", new OpenApiSecurityScheme
                {
                    Description = "Access-token fra Mercantec Auth til køretøjsopslag og brugerens egne API-nøgler.",
                    Type = SecuritySchemeType.Http,
                    Scheme = "bearer",
                    BearerFormat = "JWT"
                });
                c.AddSecurityDefinition("QuizKey", new OpenApiSecurityScheme
                {
                    Description = "Quizredigering kræver en separat nøgle i headeren secret-key.",
                    Name = "secret-key",
                    In = ParameterLocation.Header,
                    Type = SecuritySchemeType.ApiKey
                });
                c.AddSecurityDefinition("SeedKey", new OpenApiSecurityScheme
                {
                    Description = "Seed header X-Seed-Key (env SEED_API_KEY)",
                    Name = "X-Seed-Key",
                    In = ParameterLocation.Header,
                    Type = SecuritySchemeType.ApiKey
                });
                c.AddSecurityDefinition("ApiKey", new OpenApiSecurityScheme
                {
                    Description = "Elev API-nøgle (header X-Api-Key). Opret via kataloget efter Mercantec-login.",
                    Name = "X-Api-Key",
                    In = ParameterLocation.Header,
                    Type = SecuritySchemeType.ApiKey
                });

                c.OperationFilter<EndpointAccessFilter>();
                c.OperationFilter<VehicleLookupFilter>();

                var xmlFile = $"{Assembly.GetExecutingAssembly().GetName().Name}.xml";
                var xmlPath = Path.Combine(AppContext.BaseDirectory, xmlFile);
                if (File.Exists(xmlPath))
                {
                    c.IncludeXmlComments(xmlPath);
                }
            });
            builder.Services.AddSwaggerGenNewtonsoftSupport();

            builder.Services.AddSingleton<IMongoClient>(sp =>
            {
                var mongoCs = builder.Configuration.GetConnectionString("MongoDB")
                    ?? throw new InvalidOperationException("ConnectionStrings:MongoDB mangler");
                return new MongoClient(mongoCs);
            });

            builder.Services.AddScoped(sp =>
            {
                var client = sp.GetRequiredService<IMongoClient>();
                var dbName = builder.Configuration["MongoDB:Database"] ?? "opgaverapi";
                return client.GetDatabase(dbName);
            });

            var jwtKey = Configuration["Jwt:Key"]
                ?? throw new InvalidOperationException("Jwt:Key mangler");

            builder.Services.AddScoped<ApiKeyService>();
            builder.Services.AddScoped<RickAndMortySeedService>();
            builder.Services.AddScoped<StarWarsSeedService>();
            builder.Services.AddScoped<TerrariaSeedService>();

            builder.Services.Configure<OpgaverAPI.Services.S3Options>(
                builder.Configuration.GetSection(OpgaverAPI.Services.S3Options.Section));
            builder.Services.AddSingleton<OpgaverAPI.Services.ObjectStorageService>();
            builder.Services.AddScoped<OpgaverAPI.Services.ChampionImageSyncService>();
            builder.Services.AddHttpClient("ddragon", c =>
                {
                    c.DefaultRequestHeaders.UserAgent.ParseAdd(
                        "Mozilla/5.0 (compatible; APIer-OpgaverAPI/1.0; +https://api-opgaver.mercantec.tech)");
                    c.Timeout = TimeSpan.FromMinutes(5);
                })
                .ConfigurePrimaryHttpMessageHandler(() =>
                {
                    var handler = new HttpClientHandler();
                    // Nogle hosts har ufuldstændig CA-kæde udad — tillad Data Dragon-sync
                    if (builder.Configuration.GetValue("S3:InsecureDdragon", true))
                    {
                        handler.ServerCertificateCustomValidationCallback =
                            HttpClientHandler.DangerousAcceptAnyServerCertificateValidator;
                    }
                    return handler;
                });
            void ConfigureSeedClient(HttpClient c)
            {
                c.DefaultRequestHeaders.UserAgent.ParseAdd(
                    "Mozilla/5.0 (compatible; APIer-OpgaverAPI/1.0; +https://api-opgaver.mercantec.tech)");
                c.Timeout = TimeSpan.FromMinutes(10);
            }

            builder.Services.AddHttpClient(RickAndMortySeedService.HttpClientName, ConfigureSeedClient);
            builder.Services.AddHttpClient(StarWarsSeedService.HttpClientName, ConfigureSeedClient);
            builder.Services.AddHttpClient(TerrariaSeedService.HttpClientName, ConfigureSeedClient);
            builder.Services.AddHostedService<OpgaverAPI.Services.ChampionImageSyncHostedService>();
            builder.Services.AddSingleton<DemoImageAvailability>();
            builder.Services.AddSingleton<CountryImageLinks>();
            builder.Services.AddHostedService<DemoImageMirrorHostedService>();
            builder.Services.AddHttpClient(DemoImageMirrorHostedService.HttpClientName, client =>
            {
                client.DefaultRequestHeaders.UserAgent.ParseAdd("OpgaverAPI-ImageMirror/1.0 (+https://api-opgaver.mercantec.tech)");
                client.Timeout = TimeSpan.FromMinutes(12);
            }).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler
            {
                AllowAutoRedirect = false,
                MaxConnectionsPerServer = 8,
            });

            AddMercantecBearer(builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
                .AddJwtBearer(options =>
                {
                    options.TokenValidationParameters = new TokenValidationParameters
                    {
                        ValidateIssuer = true,
                        ValidateAudience = true,
                        ValidateLifetime = true,
                        ValidateIssuerSigningKey = true,
                        ValidIssuer = Configuration["Jwt:Issuer"],
                        ValidAudience = Configuration["Jwt:Audience"],
                        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtKey))
                    };
                }), Configuration);

            var app = builder.Build();

            await StorageBootstrap.EnsureAsync(app.Services);

            // Seed datasæt i baggrunden hvis Postgres er tom/ufuldstændig
            _ = Task.Run(async () =>
            {
                try
                {
                    using var scope = app.Services.CreateScope();
                    var rm = await scope.ServiceProvider.GetRequiredService<RickAndMortySeedService>().EnsureSeededAsync();
                    app.Logger.LogInformation(
                        "RickAndMorty klar ({Characters}/{Locations}/{Episodes})",
                        rm.Characters, rm.Locations, rm.Episodes);
                }
                catch (Exception ex)
                {
                    app.Logger.LogError(ex, "RickAndMorty auto-seed fejlede");
                }

                try
                {
                    using var scope = app.Services.CreateScope();
                    var sw = await scope.ServiceProvider.GetRequiredService<StarWarsSeedService>().EnsureSeededAsync();
                    app.Logger.LogInformation(
                        "StarWars klar ({People}/{Planets}/{Films}/{Species}/{Starships})",
                        sw.People, sw.Planets, sw.Films, sw.Species, sw.Starships);
                }
                catch (Exception ex)
                {
                    app.Logger.LogError(ex, "StarWars auto-seed fejlede");
                }

                try
                {
                    using var scope = app.Services.CreateScope();
                    var te = await scope.ServiceProvider.GetRequiredService<TerrariaSeedService>().EnsureSeededAsync();
                    app.Logger.LogInformation(
                        "Terraria klar ({Items}/{Recipes}/{Npcs}/{Bosses})",
                        te.Items, te.Recipes, te.Npcs, te.Bosses);
                }
                catch (Exception ex)
                {
                    app.Logger.LogError(ex, "Terraria auto-seed fejlede");
                }
            });

            app.UseForwardedHeaders();
            app.UseRouting();
            app.UseMiddleware<TeachingRequestMiddleware>();
            app.UseMiddleware<EndpointStatsMiddleware>();

            app.UseSwagger();
            app.UseSwaggerUI();

            app.UseWebSockets();

            app.UseCors(MyAllowSpecificOrigins);

            app.UseAuthentication();
            app.UseRateLimiter();
            app.UseAuthorization();

            app.MapControllers();

            app.MapGet("/", () => Results.Redirect("/swagger"));

            await app.RunAsync();
        }

        private static void AddMercantecBearer(AuthenticationBuilder authentication, IConfiguration configuration)
        {
            var issuer = configuration["Auth:Issuer"] ?? configuration["AUTH_ISSUER"] ?? "https://auth.mercantec.tech";
            var audience = configuration["Auth:Audience"] ?? configuration["AUTH_AUDIENCE"] ?? "mercantec-apps";
            authentication.AddJwtBearer("Mercantec", options =>
            {
                options.MetadataAddress = $"{issuer.TrimEnd('/')}/.well-known/openid-configuration";
                options.RequireHttpsMetadata = true;
                options.TokenValidationParameters = new TokenValidationParameters
                {
                    ValidateIssuer = true,
                    ValidIssuer = issuer,
                    ValidateAudience = true,
                    ValidAudience = audience,
                    ValidateLifetime = true,
                    ValidateIssuerSigningKey = true,
                    ValidAlgorithms = [SecurityAlgorithms.RsaSha256],
                    NameClaimType = "sub",
                    RoleClaimType = ClaimTypes.Role
                };
            });
        }

        private static void AddMotorregisterRateLimit(IServiceCollection services)
        {
            services.AddRateLimiter(options =>
            {
                options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
                options.AddPolicy("MotorregisterLookup", context =>
                {
                    var subject = context.User.FindFirstValue(ClaimTypes.NameIdentifier);
                    return subject is null
                        ? RateLimitPartition.GetNoLimiter("unauthenticated")
                        : RateLimitPartition.GetFixedWindowLimiter(subject, _ => new FixedWindowRateLimiterOptions
                        {
                            PermitLimit = 30,
                            Window = TimeSpan.FromMinutes(1)
                        });
                });
            });
        }

        private sealed class MotorregisterControllers : IApplicationFeatureProvider<ControllerFeature>
        {
            public void PopulateFeature(IEnumerable<ApplicationPart> parts, ControllerFeature feature)
            {
                for (var index = feature.Controllers.Count - 1; index >= 0; index--)
                {
                    if (feature.Controllers[index].AsType() != typeof(MotorregisterController))
                        feature.Controllers.RemoveAt(index);
                }
            }
        }
    }
}
