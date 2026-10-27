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
