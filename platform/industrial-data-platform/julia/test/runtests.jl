using Test

include(joinpath(@__DIR__, "..", "corridor_delay.jl"))

function request_fixture()
    Dict(
        "id" => "yard-congestion-17",
        "corridor" => "yard-a-gate-4",
        "frame" => "LINEAR-REFERENCE:YARD-A",
        "sourceIds" => ["obs-gate-1", "obs-gate-2", "obs-gate-gap"],
        "observations" => [
            Dict("sourceId" => "obs-gate-1", "position" => 0.0, "utilization" => 0.60, "uncertainty" => 0.03),
            Dict("sourceId" => "obs-gate-gap", "position" => 5.0, "utilization" => nothing, "uncertainty" => nothing),
            Dict("sourceId" => "obs-gate-2", "position" => 10.0, "utilization" => 0.95, "uncertainty" => 0.08),
        ],
        "targets" => [0.0, 5.0, 10.0, 12.0],
        "parameters" => Dict(
            "threshold" => 0.75,
            "feedback" => 3.0,
            "exponent" => 2.0,
            "baseDelayHours" => 1.5,
            "ensembleSize" => 128,
            "randomSeed" => 1701,
        ),
    )
end

@testset "partial nonlinear corridor projection" begin
    first_run = project_corridor_delay(request_fixture())
    second_run = project_corridor_delay(request_fixture())

    @test first_run == second_run
    @test first_run["contractVersion"] == CONTRACT_VERSION
    @test first_run["authoritative"] === false
    @test first_run["coverage"]["status"] == "partial"
    @test first_run["missingSourceIds"] == ["obs-gate-gap"]
    @test first_run["results"][4]["status"] == "missing"
    @test first_run["results"][4]["reason"] == "outside-observed-support"
    @test first_run["results"][3]["delayP90Hours"] > first_run["results"][1]["delayP90Hours"]
    @test first_run["summaryObservation"]["sourceIds"] == request_fixture()["sourceIds"]
    @test first_run["summaryObservation"]["presence"] == "partial"
end

@testset "contract refusals" begin
    duplicate_position = request_fixture()
    duplicate_position["observations"][3]["position"] = 0.0
    @test_throws ArgumentError project_corridor_delay(duplicate_position)

    wrong_frame = request_fixture()
    wrong_frame["frame"] = "OGC:CRS84"
    @test_throws ArgumentError project_corridor_delay(wrong_frame)
end

@testset "unknown uncertainty is never substituted with exact zero" begin
    missing_uncertainty = request_fixture()
    delete!(missing_uncertainty["observations"][1], "uncertainty")
    @test_throws ArgumentError project_corridor_delay(missing_uncertainty)

    null_uncertainty = request_fixture()
    null_uncertainty["observations"][1]["uncertainty"] = nothing
    @test_throws ArgumentError project_corridor_delay(null_uncertainty)

    explicit_zero = request_fixture()
    explicit_zero["observations"][1]["uncertainty"] = 0.0
    explicit_zero["observations"][3]["uncertainty"] = 0.0
    zero_result = project_corridor_delay(explicit_zero)
    for result in zero_result["results"]
        if result["status"] == "projected"
            @test result["delayP10Hours"] == result["delayMeanHours"] == result["delayP90Hours"]
        end
    end
    @test zero_result["coverage"]["status"] == "partial"
    @test zero_result["missingSourceIds"] == ["obs-gate-gap"]

    missing_gap_uncertainty = request_fixture()
    delete!(missing_gap_uncertainty["observations"][2], "uncertainty")
    @test project_corridor_delay(missing_gap_uncertainty)["missingSourceIds"] == ["obs-gate-gap"]

    for field in ["uncertainty", "utilization", "position"]
        boolean_number = request_fixture()
        boolean_number["observations"][1][field] = false
        @test_throws ArgumentError project_corridor_delay(boolean_number)
    end
    boolean_seed = request_fixture()
    boolean_seed["parameters"]["randomSeed"] = true
    @test_throws ArgumentError project_corridor_delay(boolean_seed)
end
